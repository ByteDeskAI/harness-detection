// @ts-check
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { handleJsonRpcMessage, isReadOnlyMode } from '../lib/mcp.mjs';
import { invoke, sandbox } from './sandbox.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const CLI_ENTRY = path.join(REPO_ROOT, 'scripts', 'harness-detection.mjs');
const PKG = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
const SPEC = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'operations.spec.json'), 'utf8'));
const VENDOR = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'vendor.json'), 'utf8'));
const MCP_JSON = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.mcp.json'), 'utf8'));

/**
 * Spawn an MCP stdio server and exchange newline-delimited JSON-RPC 2.0 messages.
 * @param {string} command
 * @param {string[]} args
 * @param {NodeJS.ProcessEnv} env
 * @param {Array<Record<string, unknown>>} messages
 * @returns {Promise<Array<Record<string, any>>>}
 */
function runStdioSession(command, args, env, messages) {
  return new Promise((resolve, reject) => {
    const expectedResponses = messages.filter((m) => m.id !== undefined).length;
    const child = spawn(command, args, {
      cwd: env.HOME || REPO_ROOT,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const responses = [];
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`MCP stdio session timed out (${responses.length}/${expectedResponses} responses). stderr: ${stderr}`));
    }, 10000);

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        responses.push(JSON.parse(trimmed));
      } catch (err) {
        clearTimeout(timer);
        child.kill('SIGKILL');
        reject(new Error(`Invalid JSON-RPC stdout line: ${trimmed} (${err})`));
        return;
      }
      if (responses.length >= expectedResponses) {
        child.stdin.end();
      }
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      rl.close();
      if (responses.length < expectedResponses) {
        reject(new Error(`MCP stdio exited with code ${code} after ${responses.length}/${expectedResponses} responses. stderr: ${stderr}`));
        return;
      }
      resolve(responses);
    });

    for (const msg of messages) {
      child.stdin.write(`${JSON.stringify(msg)}\n`);
    }
    if (expectedResponses === 0) {
      child.stdin.end();
    }
  });
}

test('OperationSpec v1 schema conformance and vendor.json inclusion', () => {
  assert.deepEqual(Object.keys(SPEC).sort(), ['operations', 'service', 'specVersion']);
  assert.equal(SPEC.specVersion, '1.0.0');

  const serviceKeys = Object.keys(SPEC.service);
  for (const k of serviceKeys) {
    assert.ok(['name', 'toolPrefix', 'version', 'description'].includes(k), `Unexpected service key: ${k}`);
  }
  assert.equal(SPEC.service.name, 'harness-detection');
  assert.match(SPEC.service.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.equal(SPEC.service.toolPrefix, 'hd_');
  assert.match(SPEC.service.toolPrefix, /^[a-z][a-z0-9_]*$/);
  assert.equal(SPEC.service.version, PKG.version);

  assert.ok(Array.isArray(SPEC.operations));
  assert.equal(SPEC.operations.length, 12);

  const ids = new Set();
  const mcpNames = new Set();
  const allowedOpKeys = new Set(['id', 'cli', 'mcp', 'policy', 'inputSchema', 'outputSchema', 'compaction']);

  for (const op of SPEC.operations) {
    for (const k of Object.keys(op)) {
      assert.ok(allowedOpKeys.has(k), `Unexpected operation key "${k}" on ${op.id}`);
    }
    assert.match(op.id, /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9_-]*)*$/);
    assert.ok(!ids.has(op.id), `Duplicate operation id: ${op.id}`);
    ids.add(op.id);

    assert.ok(Array.isArray(op.cli.path) && op.cli.path.length >= 1);
    for (const seg of op.cli.path) {
      assert.match(seg, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    }

    assert.match(op.mcp.name, /^[a-z][a-z0-9_]*$/);
    assert.ok(op.mcp.name.startsWith(SPEC.service.toolPrefix), `${op.mcp.name} must start with ${SPEC.service.toolPrefix}`);
    assert.ok(!mcpNames.has(op.mcp.name), `Duplicate MCP tool name: ${op.mcp.name}`);
    mcpNames.add(op.mcp.name);
    assert.ok(typeof op.mcp.title === 'string' && op.mcp.title.length > 0);
    assert.ok(typeof op.mcp.description === 'string' && op.mcp.description.length > 0);

    assert.ok(['read', 'write', 'destructive'].includes(op.policy.access));
    assert.equal(typeof op.inputSchema, 'object');
    assert.equal(typeof op.outputSchema, 'object');
  }

  assert.ok(Array.isArray(VENDOR.output) && VENDOR.output.includes('operations.spec.json'), 'vendor.json must include operations.spec.json');
});

test('Layer 4: Golden tool-schema parity between live MCP tools/list and operations.spec.json', async (t) => {
  const { env } = sandbox(t);
  const resp = await handleJsonRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { env });
  const liveTools = resp?.result?.tools;
  assert.ok(Array.isArray(liveTools));
  assert.equal(liveTools.length, SPEC.operations.length);

  const specByName = new Map(SPEC.operations.map((op) => [op.mcp.name, op]));
  for (const tool of liveTools) {
    const specOp = specByName.get(tool.name);
    assert.ok(specOp, `Live tool "${tool.name}" missing from operations.spec.json`);
    assert.equal(tool.description, specOp.mcp.description, `Description mismatch for ${tool.name}`);
    assert.deepEqual(tool.inputSchema, specOp.inputSchema, `inputSchema mismatch for ${tool.name}`);
  }

  // Verify read-only guard matches policy.access in operations.spec.json
  assert.equal(isReadOnlyMode({}), false);
  assert.equal(isReadOnlyMode({ HARNESS_DETECTION_READ_ONLY: 'false' }), false);
  assert.equal(isReadOnlyMode({ HARNESS_DETECTION_READ_ONLY: 'true' }), true);
  assert.equal(isReadOnlyMode({ HARNESS_DETECTION_READ_ONLY: '1' }), true);

  const roEnv = { ...env, HARNESS_DETECTION_READ_ONLY: 'true' };
  const roList = await handleJsonRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { env: roEnv });
  const expectedReadNames = SPEC.operations.filter((op) => op.policy.access === 'read').map((op) => op.mcp.name);
  const actualReadNames = roList?.result?.tools.map((tool) => tool.name);
  assert.deepEqual(actualReadNames, expectedReadNames);

  const blocked = await handleJsonRpcMessage(
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'hd_register_harness', arguments: { id: 'x' } } },
    { env: roEnv },
  );
  assert.equal(blocked?.error?.code, -32602);
  assert.match(blocked?.error?.message, /read-only/i);

  const unknown = await handleJsonRpcMessage(
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'hd_nonexistent', arguments: {} } },
    { env: roEnv },
  );
  assert.equal(unknown?.error?.code, -32602);
  assert.match(unknown?.error?.message, /Unknown tool/);
});

test('Layer 3: Live black-box stdio JSON-RPC TCK, read-only gating, and CLI <-> MCP parity', async (t) => {
  const { env } = sandbox(t);

  // 1. Full read-write stdio session
  const responses = await runStdioSession(process.execPath, [CLI_ENTRY, 'mcp'], env, [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'tck', version: '1.0.0' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'hd_status', arguments: {} } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'hd_list_models', arguments: { mode: 'cache-only', view: 'full' } } },
  ]);

  const [initResp, listResp, statusResp, modelsResp] = responses;
  assert.equal(initResp.result.protocolVersion, '2025-11-25');
  assert.equal(initResp.result.serverInfo.name, 'harness-detection');
  assert.equal(initResp.result.serverInfo.version, PKG.version);
  assert.ok(initResp.result.capabilities.tools);
  assert.ok(initResp.result.capabilities.resources);

  assert.equal(listResp.result.tools.length, 12);
  assert.deepEqual(
    listResp.result.tools.map((tool) => tool.name),
    SPEC.operations.map((op) => op.mcp.name),
  );

  assert.equal(statusResp.result.isError, false);
  const mcpStatus = JSON.parse(statusResp.result.content[0].text);
  assert.equal(mcpStatus.ok, true);
  assert.equal(mcpStatus.pluginVersion, PKG.version);
  assert.equal(mcpStatus.detectionHome, env.HARNESS_DETECTION_HOME);

  assert.equal(modelsResp.result.isError, false);
  const mcpModels = JSON.parse(modelsResp.result.content[0].text);
  assert.equal(mcpModels.ok, true);
  assert.equal(mcpModels.schemaVersion, 1);
  assert.ok(Array.isArray(mcpModels.harnesses));

  // 2. CLI <-> MCP parity in the same sandbox
  const cliStatus = JSON.parse(invoke(env, [CLI_ENTRY, 'status']));
  assert.equal(cliStatus.ok, mcpStatus.ok);
  assert.equal(cliStatus.pluginVersion, mcpStatus.pluginVersion);
  assert.equal(cliStatus.detectionHome, mcpStatus.detectionHome);
  assert.deepEqual(cliStatus.detectedIds, mcpStatus.detectedIds);
  assert.deepEqual(cliStatus.summary, mcpStatus.summary);

  const cliModels = JSON.parse(invoke(env, [CLI_ENTRY, 'models', '--mode', 'cache-only']));
  assert.deepEqual(cliModels, mcpModels);

  // 3. Live read-only stdio session (HARNESS_DETECTION_READ_ONLY=true)
  const roEnv = { ...env, HARNESS_DETECTION_READ_ONLY: 'true' };
  delete roEnv.HARNESS_DETECTION_NO_AUTOSTART;
  const roResponses = await runStdioSession(process.execPath, [CLI_ENTRY, 'mcp'], roEnv, [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'hd_catalog_update', arguments: {} } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'hd_watch', arguments: { action: 'start' } } },
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'hd_subscribers', arguments: { action: 'register', id: 'x', command: 'echo' } } },
    { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'hd_status', arguments: {} } },
  ]);

  const [, roListResp, roCatResp, roWatchResp, roSubResp, roStatusResp] = roResponses;
  const expectedReadNames = SPEC.operations.filter((op) => op.policy.access === 'read').map((op) => op.mcp.name);
  assert.deepEqual(
    roListResp.result.tools.map((tool) => tool.name),
    expectedReadNames,
  );
  for (const blockedResp of [roCatResp, roWatchResp, roSubResp]) {
    assert.equal(blockedResp.error.code, -32602);
    assert.match(blockedResp.error.message, /read-only/i);
  }
  assert.equal(roStatusResp.result.isError, false);
  assert.equal(JSON.parse(roStatusResp.result.content[0].text).ok, true);
});

test('Layer 5: Real .mcp.json launcher smoke test', async (t) => {
  const { env } = sandbox(t);
  const serverCfg = MCP_JSON.mcpServers['harness-detection'];
  assert.ok(serverCfg, '.mcp.json must define mcpServers["harness-detection"]');
  assert.equal(serverCfg.command, 'node');
  assert.ok(Array.isArray(serverCfg.args));

  const launcherArgs = serverCfg.args.map((arg) => arg.replace('${CLAUDE_PLUGIN_ROOT}', REPO_ROOT));
  const launcherEnv = { ...env, HARNESS_DETECTION_PLUGIN_ROOT: REPO_ROOT };

  const responses = await runStdioSession(process.execPath, launcherArgs, launcherEnv, [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'hd_status', arguments: {} } },
  ]);

  const [initResp, listResp, statusResp] = responses;
  assert.equal(initResp.result.serverInfo.name, 'harness-detection');
  assert.equal(initResp.result.serverInfo.version, PKG.version);
  assert.equal(listResp.result.tools.length, 12);
  const status = JSON.parse(statusResp.result.content[0].text);
  assert.equal(status.ok, true);
  assert.equal(status.pluginRoot, REPO_ROOT);
});
