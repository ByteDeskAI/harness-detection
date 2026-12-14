// @ts-check
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { loadMergedCatalog } from '../lib/catalog.mjs';
import { createIconResolver, iconFields, iconOption } from '../lib/models/icons.mjs';
import { InvalidModelRequest, listModels } from '../lib/models/index.mjs';
import { validateRequest } from '../lib/models/operation.mjs';
import { probeHarness, scanWorkspace } from '../lib/scanner.mjs';
import { executable, invoke, sandbox, write } from './sandbox.mjs';

const cli = 'scripts/harness-detection.mjs';
const spi = 'scripts/spi-provider.mjs';
const ids = ['codex', 'claude', 'gemini-cli', 'ollama', 'lmstudio', 'pi'];

test('both icon themes match across the Node API, SPI, CLI and MCP without probes or cache writes', async t => {
  const { env, root } = sandbox(t);
  const trap = path.join(root, 'called');
  executable(path.join(env.PATH, 'codex'), "require('node:fs').writeFileSync(" + JSON.stringify(trap) + ",'called')");
  const req = /** @type {const} */ ({ harnessIds: ids, mode: 'cache-only' });
  const compact = await listModels(req, { env });
  assert.equal(compact.harnesses.length, ids.length);
  assert.ok(compact.harnesses.every(h => !('icon' in h)));
  /** @type {Map<string, string>} */
  const keys = new Map();
  for (const icons of iconOption.schema.enum) {
    const snapshot = await listModels({ ...req, icons }, { env });
    const output = invoke(env, [cli, 'models', '--mode', req.mode, '--harnesses', ids.join(','), '--icons=' + icons]);
    assert.deepEqual(JSON.parse(output), snapshot);
    const wire = JSON.parse(invoke(env, [spi], JSON.stringify({ op: 'list-models', params: { ...req, icons } })));
    assert.deepEqual(wire.result, snapshot);
    const mcp = JSON.parse(invoke(env, [cli, 'mcp'], JSON.stringify({
      id: 1, method: 'tools/call', params: { name: 'hd_list_models', arguments: { mode: req.mode, harness_ids: ids, icons } },
    })));
    assert.deepEqual(mcp.result.structuredContent, snapshot);
    assert.deepEqual(JSON.parse(mcp.result.content[0].text), snapshot);
    const originalRows = snapshot.harnesses.map(({ icon, ...row }) => {
      assert.ok(icon && Object.isFrozen(icon));
      assert.equal(icon.mimeType, 'image/png');
      assert.equal(icon.fallback, row.id === 'pi');
      const file = row.id === 'pi' ? 'generic' : row.id === 'codex' ? 'codex-' + icons : row.id;
      const bytes = Buffer.from(icon.base64, 'base64');
      assert.ok(bytes.length < 4096);
      assert.equal(bytes.toString('base64'), icon.base64);
      assert.deepEqual(bytes, fs.readFileSync('catalog/icons/' + file + '.png'));
      assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [64, 64]);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), icon.sha256);
      if (keys.has(row.id)) assert.equal(keys.get(row.id) !== icon.sha256, row.id === 'codex');
      keys.set(row.id, icon.sha256);
      return row;
    });
    assert.deepEqual(originalRows, compact.harnesses);
  }
  assert.equal(new Set(keys.values()).size, ids.length);
  assert.ok(!fs.existsSync(trap) && !fs.existsSync(env.HARNESS_DETECTION_HOME));
});

test('summary, registry, workspace and detail projections keep icons out of persistent state and events', t => {
  const { env, root } = sandbox(t);
  const run = (/** @type {string[]} */ ...args) => JSON.parse(invoke(env, [cli, ...args]));
  const request = (/** @type {string} */ op, params = {}) =>
    JSON.parse(invoke(env, [spi], JSON.stringify({ op, params: { ...params, icons: 'dark' } }))).result;
  const call = (/** @type {string} */ name, args = {}) => JSON.parse(JSON.parse(invoke(env, [cli, 'mcp'],
    JSON.stringify({ id: 2, method: 'tools/call', params: { name, arguments: { ...args, icons: 'dark' } } }))).result.content[0].text);
  const repo = path.join(root, 'project');
  write(path.join(repo, '.codex/config.toml'), '');
  write(path.join(root, '.codex/config.toml'), '');
  const expected = iconFields('codex', 'dark').icon;
  assert.ok(expected);
  const catalog = loadMergedCatalog({ env });
  assert.equal(probeHarness(catalog.byId.get('codex'), { env, icons: 'dark' }).icon, expected);
  const query = ['--icons', 'dark'];
  const initial = run('get', 'codex', ...query);
  assert.deepEqual(initial.harness.icon, expected);
  assert.ok(!('icon' in run('get', 'codex').harness));
  const scan = run('scan', '--harnesses', 'codex', ...query);
  assert.deepEqual(scan.registry.harnesses.codex.icon, expected);
  assert.ok(scan.spiRegistration.descriptor.features.includes('harness-icons'));
  assert.deepEqual(run('status', ...query).icons.codex, expected);
  assert.deepEqual(call('hd_status').icons.codex, expected);
  assert.deepEqual(call('hd_get_harness', { id: 'codex' }).harness.icon, expected);
  assert.deepEqual(call('hd_scan', { harness_ids: ['codex'] }).registry.harnesses.codex.icon, expected);
  const ws = run('workspace', repo, ...query);
  assert.deepEqual(ws.workspace.harnesses.codex.icon, expected);
  assert.deepEqual(call('hd_scan_workspace', { repo_path: repo }).workspace.harnesses.codex.icon, expected);
  assert.deepEqual(scanWorkspace(repo, { env, emitEvents: true, icons: 'light' }).emittedEvents, []);
  const project = { scope: 'project', repoRoot: repo };
  assert.deepEqual(request('detect', project).harnesses.codex.icon, expected);
  assert.deepEqual(request('get-harness', { id: 'codex' }).harness.icon, expected);
  assert.deepEqual(request('scan', project).icons.codex, expected);
  assert.deepEqual(request('scan').icons.codex, expected);
  for (const file of [ws.file, initial.file, path.join(env.HARNESS_DETECTION_HOME, 'registry.json')]) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /"icon"|"base64"/);
  }
});

test('unsupported icon requests fail before discovery and unknown IDs cannot select files', t => {
  const { env } = sandbox(t);
  const invalid = '../codex';
  const bad = JSON.parse(invoke(env, [spi], JSON.stringify({ op: 'detect', params: { icons: invalid } })));
  assert.equal(bad.error.code, 'INVALID_PARAMS');
  for (const args of [['models', '--icons', 'dark', '--icons', 'light'], ['scan', '--icons', invalid]]) {
    assert.match(invoke(env, [cli, ...args], '', 1), /--icons/);
  }
  for (const icons of [null, 1, {}, invalid]) {
    assert.throws(() => validateRequest({ icons }), InvalidModelRequest);
    const rpc = JSON.parse(invoke(env, [cli, 'mcp'], JSON.stringify({
      id: 3, method: 'tools/call', params: { name: 'hd_list_models', arguments: { icons } },
    })));
    assert.equal(rpc.result.isError, true);
  }
  assert.ok(!fs.existsSync(env.HARNESS_DETECTION_HOME));
  assert.equal(iconFields(invalid, 'light').icon?.fallback, true);
});

test('read only trusted assets once and recover from damaged and missing PNGs', () => {
  /** @type {string[]} */
  const calls = [];
  const resolve = createIconResolver(file => {
    const name = path.basename(file.pathname);
    calls.push(name);
    if (name === 'claude.png') return Buffer.from('broken');
    return fs.readFileSync(file);
  });
  assert.deepEqual(resolve('claude', undefined), {});
  assert.equal(calls.length, 0);
  assert.equal(resolve('claude', 'light').icon?.fallback, true);
  assert.equal(resolve('not-in-catalog', 'dark').icon?.fallback, true);
  assert.equal(resolve('ollama', 'light').icon, resolve('ollama', 'dark').icon);
  assert.deepEqual(calls, ['claude.png', 'generic.png', 'ollama.png']);
  const missing = createIconResolver(() => { throw new Error('No file'); });
  assert.deepEqual(missing('codex', 'dark'), {});
});
