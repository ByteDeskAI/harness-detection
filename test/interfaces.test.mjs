// @ts-check
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { handleJsonRpcMessage } from '../lib/mcp.mjs';
import { fromCli, fromMcp, modelOperation } from '../lib/models/operation.mjs';
import { sandbox, invoke, write } from './sandbox.mjs';

const cli = 'scripts/harness-detection.mjs';
const spi = 'scripts/spi-provider.mjs';
const bootstrap = 'scripts/bootstrap.mjs';

test('all modes in help and MCP schema round-trip to the same canonical model request', t => {
  const { env } = sandbox(t);
  const help = invoke(env, [cli, '--help']);
  assert.equal(invoke(env, [cli, 'models', '--help']), help);
  const rpc = JSON.parse(invoke(env, [cli, 'mcp'], '{"method":"tools/list","id":1}'));
  const tool = rpc.result.tools.find((/** @type {{ name: string }} */ item) => item.name === modelOperation.tool);
  assert.deepEqual(tool.inputSchema, modelOperation.inputSchema);
  assert.equal(tool.inputSchema.properties.mode.default, 'auto');
  assert.ok(help.includes('models [--harnesses a,b] [--mode ' + tool.inputSchema.properties.mode.enum.join('|') + ']'));
  const themes = tool.inputSchema.properties.icons.enum;
  assert.deepEqual(themes, ['light', 'dark']);
  assert.ok(help.includes('[--icons ' + themes.join('|') + ']'));
  for (const name of ['hd_status', 'hd_scan', 'hd_get_harness', 'hd_scan_workspace']) {
    const entry = rpc.result.tools.find((/** @type {{ name: string }} */ t) => t.name === name);
    assert.deepEqual(entry.inputSchema.properties.icons, tool.inputSchema.properties.icons);
  }
  assert.deepEqual(fromCli([]), fromMcp({}));
  for (const mode of modelOperation.inputSchema.properties.mode.enum) {
    assert.deepEqual(fromCli(['--mode=' + mode, '--harnesses=codex,pi']), fromMcp({ mode, harness_ids: ['codex', 'pi'] }));
  }
  const output = JSON.parse(invoke(env, [cli, 'models', '--mode=cache-only']));
  assert.equal(output.ok, true);
  assert.ok(output.harnesses.every((/** @type {{ freshness: string }} */ h) => h.freshness === 'none'));
});

test('existing CLI and SPI operations retain their JSON shapes across cold bootstrap, user changes and errors', t => {
  const { env, root } = sandbox(t);
  const run = (/** @type {string[]} */ ...args) => JSON.parse(invoke(env, [cli, ...args]));
  const request = (/** @type {string} */ op, params = {}) => JSON.parse(invoke(env, [spi], JSON.stringify({ op, params })));
  const file = write(path.join(root, 'def.json'), '{"id":"sample","displayName":"Example","capabilities":{}}');
  const remote = write(path.join(root, 'remote.json'), '{"harnesses":[{"id":"remote","displayName":"Remote","capabilities":{}}]}');
  write(path.join(root, 'package.json'));
  assert.ok(request('spi.ping').result.pong);
  assert.ok(request('detect').result.harnesses.codex);
  assert.ok(request('scan').result.updatedAt);
  assert.ok(request('scan', { scope: 'project', repoRoot: root }).result.updatedAt);
  assert.ok(request('discover-unknown').result.candidates);
  assert.equal(JSON.parse(invoke(env, [spi], '{')).error.code, 'INVALID_REQUEST');
  assert.equal(JSON.parse(invoke(env, [spi])).error.code, 'UNSUPPORTED_OP');
  assert.equal(request('scan', { scope: 'project', repoRoot: 5 }).error.code, 'INTERNAL');
  assert.ok(run('status').catalogLayers);
  assert.ok(run('scan', '--harnesses=codex,claude', '--no-unknown', '--no-events').registry.harnesses.claude);
  assert.ok(run('scan', '--harness', 'codex').ok);
  assert.ok(run('scan').ok);
  assert.equal(run('get', 'codex', '--rescan').harness.id, 'codex');
  assert.ok(run('get', '--id', 'codex').ok);
  assert.ok(run('workspace', '--emit-events').workspace);
  assert.ok(run('workspace', '--repo', root).workspace);
  assert.ok(run('workspace', '--', root).workspace);
  assert.ok(run('discover').ok);
  assert.ok(run('discover', '--repo', root).ok);
  assert.ok(run('catalog').harnesses.length);
  assert.ok(run('catalog', 'update', '--url', remote, '--dry-run').dryRun);
  assert.ok(run('catalog', 'register', '--file', file).ok);
  assert.ok(run('catalog', 'remove', 'sample').ok);
  assert.ok(run('audit-repos', '--root', root, '--no-installed').ok);
  assert.ok(run('audit-repos').ok);
  assert.ok(run('audit-repos', root).ok);
  assert.ok(run('watch').ok);
  assert.ok(run('watch', 'install-service', '--dry-run').dryRun);
  assert.ok(run('watch', 'uninstall-service', '--dry-run').dryRun);
  assert.equal(run('watch', 'stop').stopped, false);
  assert.deepEqual(run('subscribers').subscribers, []);
  assert.ok(run('subscribers', 'register', '--id', 'sub', '--command', process.execPath,
    '--arg=-e', '--arg=process.exit(0)', '--events=*', '--scopes=global', '--harnesses=claude').ok);
  assert.ok(run('subscribers', 'test', 'sub').ok);
  assert.ok(run('subscribers', 'unregister', '--id', 'sub').ok);
  assert.ok(run('subscribers', 'register', 'two', '--command', process.execPath).ok);
  assert.ok(run('subscribers', 'unregister', 'two').ok);
  assert.ok(run('events').events);
  assert.ok(run('events', '--limit=1', '--scope=global', '--harness=pi', '--type=workspace_changed', '--since=2020').events);
  for (const args of [['get'], ['catalog', 'register'], ['catalog', 'remove'], ['watch', 'bad'],
    ['subscribers', 'unregister'], ['subscribers', 'test'], ['subscribers', 'bad'], ['catalog', 'bad'], ['bad']]) {
    assert.match(invoke(env, [cli, ...args], '', 1), /Unknown|Usage/);
  }
  const registry = path.join(env.HARNESS_DETECTION_HOME, 'registry.json');
  for (const payload of ['{}', '{"updatedAt":"bad"}', '{"updatedAt":"2000-01-01"}']) {
    write(registry, payload);
    assert.ok(JSON.parse(invoke(env, [bootstrap, '--json'])).scannedSystem);
  }
  assert.equal(JSON.parse(invoke(env, [bootstrap, '--json'])).scannedSystem, false);
  fs.unlinkSync(registry);
  write(path.join(env.HARNESS_DETECTION_HOME, 'config.json'), '{"watcher":{"autoStart":false}}');
  delete env.HARNESS_DETECTION_NO_AUTOSTART;
  assert.ok(JSON.parse(invoke(env, [bootstrap, '--json'])).watcher.skipped);
  fs.unlinkSync(registry);
  const lines = invoke(env, [cli, 'mcp'], '\n!\n{"method":"ping","id":42}\n').trim().split('\n');
  assert.equal(JSON.parse(lines[0] ?? '').error.code, -32700);
  assert.equal(JSON.parse(lines[1] ?? '').id, 42);
  assert.ok(fs.existsSync(registry));
});

test('MCP registry, catalog, subscriptions, resources and safe watcher previews', async t => {
  const { env, root } = sandbox(t);
  const rpc = async (/** @type {string} */ method, params = {}) => {
    const response = await handleJsonRpcMessage({ method, id: 1, params }, { env, cwd: root });
    return JSON.parse(JSON.stringify(response));
  };
  const call = async (/** @type {string} */ name, args = {}) => {
    const result = (await rpc('tools/call', { name, arguments: args })).result;
    return JSON.parse(result.content[0].text);
  };
  assert.equal(await rpc('notifications/initialized'), null);
  assert.equal((await rpc('initialize', { protocolVersion: 'old' })).result.protocolVersion, '2025-11-25');
  assert.equal((await rpc('missing')).error.code, -32601);
  assert.equal((await rpc('tools/call', { name: 'missing' })).error.code, -32602);
  assert.equal((await rpc('resources/read', { uri: 'missing' })).error.code, -32602);
  for (const uri of ['registry', 'catalog']) {
    const res = await rpc('resources/read', { uri: 'harness-detection://' + uri });
    assert.ok(JSON.parse(res.result.contents[0].text).harnesses);
  }
  assert.ok((await call('hd_status')).ok);
  assert.ok((await call('hd_scan')).ok);
  assert.ok((await call('hd_scan', { harness_ids: ['pi'], include_unknown: false, emit_events: false })).ok);
  assert.ok((await call('hd_get_harness', { id: 'codex' })).ok);
  assert.ok((await call('hd_scan_workspace')).ok);
  assert.ok((await call('hd_scan_workspace', { repo_path: root })).ok);
  assert.ok((await call('hd_discover_unknown')).ok);
  assert.ok((await call('hd_audit_repos')).ok);
  assert.ok((await call('hd_audit_repos', { roots: [root], include_installed_plugins: false })).ok);
  assert.ok((await call('hd_events')).ok);
  assert.ok((await call('hd_events', { limit: 1, type: 'harness_installed', harness: 'codex', since: '2020', scope: 'global' })).ok);
  assert.ok((await call('hd_watch')).ok);
  for (const action of ['install-service', 'uninstall-service']) assert.ok((await call('hd_watch', { action, dry_run: true })).dryRun);
  assert.equal((await call('hd_watch', { action: 'stop' })).stopped, false);
  assert.equal((await call('hd_watch', { action: 'other' })).ok, false);
  assert.deepEqual((await call('hd_subscribers')).subscribers, []);
  assert.equal((await call('hd_subscribers', { action: 'register', id: 'invalid', command: process.execPath, args: [1] })).ok, false);
  assert.equal((await call('hd_subscribers', { action: 'test' })).ok, false);
  assert.equal((await call('hd_subscribers', { action: 'unregister' })).ok, false);
  assert.ok((await call('hd_subscribers', { action: 'register', id: 'one', command: process.execPath })).ok);
  assert.ok((await call('hd_subscribers', { action: 'register', id: 'two', command: process.execPath, args: ['-e',''],
    events: ['*'], scopes: ['global'], harnesses: ['claude'], debounce_ms: 100, cooldown_ms: 250, description: 'test' })).ok);
  assert.ok((await call('hd_subscribers', { action: 'test', id: 'two' })).ok);
  assert.ok((await call('hd_subscribers', { action: 'unregister', id: 'two' })).ok);
  assert.equal((await call('hd_register_harness', { action: 'remove' })).ok, false);
  assert.ok((await call('hd_register_harness', { id: 'new' })).ok);
  assert.equal((await call('hd_register_harness', { descriptor: { id: 'invalid', category: 'bad' } })).ok, false);
  assert.ok((await call('hd_register_harness', { id: 'new', action: 'remove' })).ok);
  const url = write(path.join(root, 'catalog.json'), '{"harnesses":[]}');
  assert.equal((await call('hd_catalog_update', { url, dry_run: true })).ok, false);
});

test('lifecycle checks inspect the committed vendor tree without publishing', () => {
  const hook = 'scripts/check-lifecycle.mts';
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const ref = 'refs/heads/test ' + head + ' refs/heads/test ' + '0'.repeat(40);
  for (const args of [[], ['--pre-push']]) {
    const res = spawnSync(process.execPath, [hook, ...args], { input: ref + '\n' + ref + '\n', encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
  }
  const invalid = spawnSync(process.execPath, [hook, '--pre-push'], { input: 'invalid', encoding: 'utf8' });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Unexpected Git pre-push input/);
});

test('partial registry and old SPI details remain usable beside the model extension', async t => {
  const { env, root } = sandbox(t);
  const state = env.HARNESS_DETECTION_HOME;
  const request = (/** @type {string} */ op, params = {}) =>
    JSON.parse(invoke(env, [spi], JSON.stringify({ op, params })));
  write(path.join(state, 'registry.json'), '{"harnesses":{}}');
  write(path.join(root, 'AGENTS.md'));
  assert.equal(request('resolve-homes').result.updatedAt, null);
  const project = request('detect', { scope: 'project', repoRoot: root });
  assert.equal(project.result.updatedAt, null);
  assert.ok(project.result.detectedIds.length);
  write(path.join(state, 'harnesses/legacy.json'), '{"id":"legacy","metadata":{"tier":"basic"}}');
  const old = request('get-harness', { id: 'legacy' }).result.harness;
  assert.deepEqual(old.metadata, { tier: 'basic' });
  assert.equal(old.configDir, null);
  assert.equal(old.version, null);
  assert.equal(request('list-models', { cmd: 'untrusted' }).error.code, 'INVALID_PARAMS');
  assert.deepEqual(request('scan', { scope: 'project', repoRoot: path.join(root, 'missing') }).result.detectedIds, []);
  assert.equal(invoke(env, [cli, 'get', 'absent'], '', 1), '');
  const init = await handleJsonRpcMessage({ method: 'initialize', params: { protocolVersion: '2024-11-05' } }, { env });
  assert.equal(init?.result?.protocolVersion, '2024-11-05');
  assert.equal((await handleJsonRpcMessage(null, { env }))?.error?.code, -32601);
  write(path.join(state, 'config.json'), '{"catalog":{"remoteUrl":"file:///nonexistent"}}');
  assert.match(invoke(env, [cli, 'catalog', 'update'], '', 1), /ENOENT/);
  const resp = await handleJsonRpcMessage({ method: 'tools/call', params: { name: 'hd_catalog_update' } }, { env });
  assert.ok(resp?.result && "isError" in resp.result && resp.result.isError);
  write(path.join(state, 'watcher.json'), JSON.stringify({ pid: process.pid }));
  assert.ok(JSON.parse(invoke(env, [cli, 'watch', 'start'])).alreadyRunning);
  const started = await handleJsonRpcMessage({ method: 'tools/call', params: { name: 'hd_watch', arguments: { action: 'start' } } }, { env });
  assert.ok(JSON.parse(JSON.stringify(started)).result.content[0].text.includes('alreadyRunning'));
  fs.unlinkSync(path.join(state, 'watcher.json'));
  fs.rmSync(state, { recursive: true });
  write(state);
  delete env.HARNESS_DETECTION_NO_AUTOSTART;
  assert.equal(invoke(env, [bootstrap]), '');
  assert.equal(JSON.parse(invoke(env, [cli, 'mcp'], '{"method":"ping","id":17}')).id, 17);
});

test('lifecycle rejects malformed or inconsistent staged metadata in an isolated fixture', t => {
  const { root } = sandbox(t);
  const hook = path.resolve('scripts/check-lifecycle.mts');
  const git = (/** @type {string[]} */ ...args) => {
    const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: root } });
    assert.equal(r.status, 0, r.stderr);
  };
  const check = () => spawnSync(process.execPath, [hook], { cwd: root, encoding: 'utf8',
    env: { HOME: root, PATH: process.env.PATH, NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE } });
  git('init', '-q');
  const pkg = write(path.join(root, 'package.json'), '{"version":"1.0.0"}');
  fs.chmodSync(pkg, 0o755);
  git('add', 'package.json');
  assert.equal(check().status, 0);
  const lock = write(path.join(root, 'package-lock.json'), '{"version":"2.0.0","lockfileVersion":2,"packages":{"":{"version":"2.0.0"}}}');
  git('add', 'package-lock.json');
  assert.match(check().stderr, /Version mismatch/);
  write(lock, '{"version":"1.0.0","lockfileVersion":3,"packages":{"":{"version":"1.0.0"}}}');
  git('add', 'package-lock.json');
  assert.equal(check().status, 0);
  write(pkg, 'broken');
  git('add', 'package.json');
  assert.match(check().stderr, /Invalid JSON/);
  git('rm', '--cached', '-f', 'package.json', 'package-lock.json');
  write(path.join(root, '.claude-plugin/plugin.json'));
  git('add', '.claude-plugin/plugin.json');
  assert.match(check().stderr, /Invalid or missing version/);
});
