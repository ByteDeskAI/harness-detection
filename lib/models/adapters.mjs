// @ts-check
/** @import { Adapter, Binary, Inventory, Run } from './contracts.mjs' */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { json, normalize, object, piRows } from './normalize.mjs';
import { localCapabilities } from './capabilities.mjs';
import { execute, ollamaMetadata } from './transport.mjs';

const pi = ['--no-extensions', '--no-tools', '--no-session', '--no-mcp',
  '--no-skills', '--no-prompt-templates', '--no-context-files'];

/** @type {ReadonlyMap<string, Adapter>} */
export const adapters = new Map([
  ['codex', { binary: 'codex', source: 'codex.debug.models', args: ['debug', 'models'] }],
  ['claude', {
    binary: 'claude', source: 'claude.initialize',
    args: ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--no-session-persistence', '--strict-mcp-config', '--tools', '', '--disable-slash-commands',
      '--safe-mode', '--setting-sources', 'user', '--settings', '{"disableAllHooks":true}'],
    input: '{"type":"control_request","request_id":"hd","request":{"subtype":"initialize"}}\n',
  }],
  ['gemini-cli', {
    binary: 'gemini', source: 'gemini.list-models',
    args: ['--list-models', '--output-format', 'json', '--extensions', 'none'],
  }],
  ['kiro', { binary: 'kiro-cli', source: 'kiro.list-models', args: ['chat', '--list-models', '--format', 'json'] }],
  ['opencode', {
    binary: 'opencode', source: 'opencode.model.list', args: ['api', '--standalone', 'model.list'],
    fallback: { source: 'opencode.models', args: ['models', '--standalone'] },
  }],
  ['pi', {
    binary: 'pi', source: 'pi.get_available_models', args: [...pi, '--mode', 'rpc'],
    input: '{"id":"hd","type":"get_available_models"}\n',
    fallback: { source: 'pi.list-models', args: [...pi, '--list-models'] },
  }],
  ['ollama', { binary: 'ollama', source: 'ollama.tags', args: [] }],
  ['lmstudio', { binary: 'lms', source: 'lms.ls', args: ['ls', '--json'] }],
]);

/** @param {NodeJS.ProcessEnv} env @returns {NodeJS.ProcessEnv} */
export function probeEnvironment(env) {
  const keys = ['HOME', 'USERPROFILE', 'USER', 'PATH', 'Path', 'SystemRoot', 'LOCALAPPDATA', 'APPDATA',
    'TMPDIR', 'TEMP', 'TMP', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME',
    'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'GEMINI_CONFIG_DIR', 'PI_CODING_AGENT_DIR', 'DISABLE_TELEMETRY',
    'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'DO_NOT_TRACK'];
  /** @type {NodeJS.ProcessEnv} */
  const selected = {};
  for (const key of keys) {
    if (env[key]) selected[key] = env[key];
  }
  return {
    ...selected, CI: '1', NO_COLOR: '1', DISABLE_AUTOUPDATER: '1',
    CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1',
    CLAUDE_CODE_SKIP_PLUGIN_MCP_SERVERS: '1', CLAUDE_CODE_ENABLE_BACKGROUND_PLUGIN_REFRESH: '0',
    PI_SKIP_VERSION_CHECK: '1', GEMINI_CLI_NO_RELAUNCH: 'true', HARNESS_DETECTION_NO_AUTOSTART: '1',
    OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_MODELS_FETCH: '1',
    OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_DISABLE_DEFAULT_PLUGINS: '1',
  };
}

/** @param {Run} run @param {string} executable @param {string} text @returns {Promise<readonly unknown[]>} */
async function thinkingLevels(run, executable, text) {
  try {
    const rows = piRows(text).map(row => object(row)
      ? { reasoning: row.reasoning, thinkingLevelMap: row.thinkingLevelMap } : null);
    const helper = fileURLToPath(new URL('./pi-levels.mjs', import.meta.url));
    const res = await run([helper, executable], JSON.stringify(rows), process.execPath);
    const reply = res.ok ? json(res.value) : null;
    if (Array.isArray(reply) && reply.length === rows.length) return reply;
  } catch { /* the model list can still be useful without effort metadata */ }
  return [];
}

/** @param {Adapter} adapter @param {Binary} binary @param {Run} run @returns {Promise<Inventory>} */
async function query(adapter, binary, run) {
  const { source, fallback } = adapter;
  if (source === 'lms.ls') {
    const check = await run(['daemon', 'status', '--json']);
    if (!check.ok) return normalize(source, check);
    const daemon = json(check.value);
    if (!object(daemon) || daemon.status !== 'running') return normalize(source, { ok: false, reason: 'offline' });
  }
  const reply = await run(adapter.args, adapter.input);
  const levels = source === 'pi.get_available_models' && reply.ok
    ? await thinkingLevels(run, binary.resolvedPath, reply.value) : [];
  const result = normalize(source, reply, levels);
  if (fallback && (result.reason === 'failed' || result.reason === 'invalid-response')) {
    return normalize(fallback.source, await run(fallback.args));
  }
  return result;
}

/** @param {Adapter} adapter @param {Binary | undefined} binary @param {NodeJS.ProcessEnv} env @returns {Promise<Inventory>} */
export async function probe(adapter, binary, env) {
  const failed = normalize(adapter.source, { ok: false, reason: 'failed' });
  if (adapter.source === 'ollama.tags') return localInventory();
  if (!binary) return failed;
  let cwd;
  try {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-models-'));
    const dir = cwd;
    let childEnv = env;
    const deadline = performance.now() + 8000;
    /** @type {Run} */
    const run = (args, input = '', command = binary.path) => execute({
      command, args, input, cwd: dir, env: childEnv,
      timeoutMs: Math.max(1, Math.min(5000, deadline - performance.now())),
    });
    if (adapter.binary === 'opencode') {
      // Do not start a model server with an unverified plugin set. Older CLIs
      // without a plugin inventory can still report their isolated catalog.
      const plugins = await run(['plugin', 'list', '--standalone']);
      if (!plugins.ok && plugins.reason !== 'failed') return normalize(adapter.source, plugins);
      if (!plugins.ok || plugins.value !== 'No plugins found') {
        childEnv = { ...env, XDG_CONFIG_HOME: dir, OPENCODE_CONFIG_CONTENT: '{"plugin":[]}' };
        return { ...await query(adapter, binary, run), scope: 'isolated' };
      }
    }
    return await query(adapter, binary, run);
  } catch {
    return failed;
  } finally {
    if (cwd) {
      try { fs.rmSync(cwd, { force: true, recursive: true }); } catch { /* independent of the result */ }
    }
  }
}

/** Bound metadata work even for a large library. A failed detail lookup preserves the tag.
 * @returns {Promise<Inventory>} */
async function localInventory() {
  const deadline = performance.now() + 1500;
  const inventory = normalize('ollama.tags', await ollamaMetadata(1500));
  const models = [...inventory.models];
  const pending = models.slice(0, 32).entries();
  async function readDetails() {
    for (const [index, model] of pending) {
      const remaining = deadline - performance.now();
      if (remaining < 1) break;
      const reply = await ollamaMetadata(remaining, model.id);
      if (!reply.ok) continue;
      try {
        const capabilities = localCapabilities(json(reply.value));
        if (capabilities) models[index] = { ...model, capabilities };
      } catch { /* Metadata is optional on older servers. */ }
    }
  }
  await Promise.all(Array.from({ length: 4 }, readDetails));
  return { ...inventory, models };
}
