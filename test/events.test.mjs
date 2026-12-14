// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadMergedCatalog } from '../lib/catalog.mjs';
import { scanWorkspace } from '../lib/scanner.mjs';
import { installWatcherService, uninstallWatcherService } from '../lib/service.mjs';
import { dispatchSpiContractEvent, isSpiPathSuppressed, resolveSpiHome } from '../lib/spi.mjs';
import { dispatchEventToSubscribers, registerSubscriber, subscriberMatchesEvent, testSubscriber,
  unregisterSubscriber } from '../lib/subscribers.mjs';
import { classifyFileChange, collectWatchTargets, ensureWatcherRunning, getWatcherStatus,
  isPidAlive, runWatcher, startWatcherBackground, stopWatcher } from '../lib/watcher.mjs';
import { executable, sandbox, write } from './sandbox.mjs';

test('OS service commands run only against sandbox stubs, including unsupported manager and removal paths', t => {
  const { env } = sandbox(t);
  for (const name of ['systemctl', 'launchctl']) executable(path.join(env.PATH, name), 'console.log("stub")');
  for (const platform of /** @type {const} */ (['linux', 'darwin'])) {
    const result = installWatcherService({ env, platform });
    assert.equal(result.activated, true);
    assert.equal(result.commandOutput, 'stub');
    assert.ok(uninstallWatcherService({ env, platform, dryRun: true }).exists);
    assert.ok(uninstallWatcherService({ env, platform }).removed);
    assert.equal(uninstallWatcherService({ env, platform }).removed, false);
  }
  assert.equal(installWatcherService({ env, platform: 'win32' }).ok, false);
  assert.equal(uninstallWatcherService({ env, platform: 'win32' }).ok, false);
});

test('watcher state handling, classification, workspace and catalog changes remain isolated', async t => {
  const { env, root } = sandbox(t);
  for (const name of ['.mdc', '.cursorrules', '.windsurfrules', '.clinerules', '.goosehints', 'dir/rules/item']) {
    assert.equal(classifyFileChange(name), 'instruction_file_changed');
  }
  for (const name of ['a.rules', 'dir/.codex/rules/test', 'dir/policies/one']) assert.equal(classifyFileChange(name), 'policy_file_changed');
  for (const name of ['mcp.json', 'config.toml']) assert.equal(classifyFileChange(name), 'mcp_config_changed');
  for (const name of ['foo/plugins/a', 'plugins.json', 'installed_plugins.json']) assert.equal(classifyFileChange(name), 'plugin_changed');
  assert.equal(classifyFileChange(''), 'workspace_changed');
  assert.equal(isPidAlive(0), false);
  assert.equal(isPidAlive(2147483647), false);
  const state = path.join(env.HARNESS_DETECTION_HOME, 'watcher.json');
  write(state, '{"pid":0}');
  assert.ok(getWatcherStatus({ env }).stale);
  assert.equal(stopWatcher({ env }).stopped, false);
  assert.ok(!fs.existsSync(state));
  write(state, JSON.stringify({ pid: process.pid, watchedPaths: [root] }));
  assert.equal(startWatcherBackground({ env }).alreadyRunning, true);
  assert.equal(ensureWatcherRunning({ env }).ok, true);
  fs.unlinkSync(state);
  const repo = path.join(root, 'project');
  for (const name of ['.claude', '.agents', '.codex', '.cursor', '.github/instructions', '.windsurf/rules']) {
    fs.mkdirSync(path.join(repo, name), { recursive: true });
  }
  fs.mkdirSync(path.join(root, '.config'));
  write(path.join(root, '.claude/rules/a.md'));
  write(path.join(root, '.codex/rules/default.rules'));
  const file = write(path.join(repo, 'AGENTS.md'));
  scanWorkspace(repo, { env });
  assert.ok(collectWatchTargets({}, { env }).has(repo));
  const targets = collectWatchTargets({ harnesses: { x: { detected: true, rulesDirs: [null, file, '/nonexistent'] } } }, { env });
  assert.ok(!targets.has(file));
  const watcher = runWatcher({ env });
  t.after(() => watcher.close());
  assert.equal(getWatcherStatus({ env }).watchedCount, watcher.watchedCount);
  assert.ok(watcher.watchedPaths.includes(repo));
  const custom = path.join(env.HARNESS_DETECTION_HOME, 'custom-harnesses');
  await sleep(80);
  write(path.join(custom, 'ignored.tmp'));
  write(path.join(custom, 'new.json'), '{"id":"new","displayName":"New","capabilities":{}}');
  write(path.join(root, '.config/changed'));
  write(path.join(repo, '.gitignore'));
  write(file, '# changed');
  write(file, '# changed again');
  const events = path.join(env.HARNESS_DETECTION_HOME, 'events.jsonl');
  for (let i = 0; i < 40; i++) {
    if (fs.existsSync(events) && fs.readFileSync(events, 'utf8').includes('catalog_updated')
        && fs.readFileSync(events, 'utf8').includes('Workspace harness file changed')) break;
    await sleep(50);
  }
  const log = fs.readFileSync(events, 'utf8');
  assert.match(log, /catalog_updated/);
  assert.match(log, /Workspace harness file changed/);
  assert.doesNotMatch(log, /ignored.tmp|gitignore/);
  watcher.close();
  assert.equal(getWatcherStatus({ env }).running, false);
});

test('subscriber validation, match filters and cooldown guard against duplicate or invalid dispatches', t => {
  const { env, root } = sandbox(t);
  const command = executable(path.join(root, 'ok'), 'process.exit(0)');
  const id = 'subscriber';
  for (const args of [{ id: '', command }, { id, command: ' ' },
    { id, command, events: ['nonsense'] }]) assert.equal(registerSubscriber(args, { env }).ok, false);
  assert.equal(unregisterSubscriber(id, { env }).ok, false);
  assert.equal(testSubscriber(id, null, { env }).ok, false);
  const event = { type: 'instruction_file_changed', harness: 'codex' };
  const valid = { id, command, harnesses: ['codex'], scopes: ['global'], events: [event.type] };
  for (const overrides of [{ enabled: false }, { harnesses: ['other'] }, { scopes: ['project'] }, { events: ['other'] }]) {
    assert.equal(subscriberMatchesEvent({ ...valid, ...overrides }, event), false);
  }
  assert.ok(subscriberMatchesEvent(valid, event));
  const sub = registerSubscriber({ id, command, harnesses: [], events: [], scopes: [], cooldownMs: 0, debounceMs: 0 }, { env });
  assert.ok(sub.ok);
  write(path.join(env.HARNESS_DETECTION_HOME, 'subscribers/ignored'));
  assert.ok(testSubscriber(id, null, { env }).ok);
  assert.deepEqual(dispatchEventToSubscribers(event, { env }).dispatched, []);
  assert.ok(registerSubscriber({ ...valid, id: 'second', events: ['*'], harnesses: ['*'] }, { env }).ok);
  assert.equal(dispatchEventToSubscribers({}, { env }).dispatched.length, 1);
  assert.ok(registerSubscriber({ ...valid, id: 'disabled', enabled: false }, { env }).ok);
  assert.equal(testSubscriber('disabled', null, { env }).ok, false);
});

test('static SPI contributions, event routing, filters and TTL suppression', t => {
  const { env, root } = sandbox(t);
  assert.equal(resolveSpiHome({ XDG_CONFIG_HOME: root }), path.join(root, 'harness-spi'));
  assert.equal(resolveSpiHome({ USERPROFILE: root }), path.join(root, '.config/harness-spi'));
  assert.equal(resolveSpiHome({}), path.join(os.homedir(), '.config/harness-spi'));
  const contracts = path.join(env.HARNESS_SPI_HOME, 'contracts');
  const providers = path.join(contracts, 'harness-catalog@1/providers');
  write(path.join(providers, 'invalid'));
  write(path.join(providers, 'disabled.json'), '{"enabled":false}');
  write(path.join(providers, 'empty.json'), '{"contract":"harness-catalog@1"}');
  write(path.join(providers, 'static.json'), JSON.stringify({ contract: 'harness-catalog@1', transports: {
    static: { 'list-definitions': { definitions: [null, { id: 'valid', binaries: [{ name: 'valid' }] }] } },
  } }));
  assert.equal(loadMergedCatalog({ env }).byId.get('valid').catalogSource, 'spi-catalog');
  const contract = 'harness-discovery@1';
  const dir = path.join(contracts, contract);
  const suppress = path.join(dir, 'suppressions');
  const expiresAt = Date.now() + 10000;
  write(path.join(suppress, 'ignore'));
  const expired = write(path.join(suppress, 'expired.json'), '{"expiresAt":123}');
  write(path.join(suppress, 'unknown.json'), JSON.stringify({ expiresAt, eventTypes: ['unknown'] }));
  write(path.join(suppress, 'other.json'), JSON.stringify({ expiresAt, subjects: ['relative'] }));
  assert.equal(isSpiPathSuppressed(null, 'unknown', { env }), false);
  assert.ok(!fs.existsSync(expired));
  const file = path.join(root, 'file');
  assert.equal(isSpiPathSuppressed(file, 'other', { env }), false);
  write(path.join(suppress, 'wildcard.json'), JSON.stringify({ expiresAt, subjects: ['*'] }));
  assert.ok(dispatchSpiContractEvent({ file, type: 'other' }, { env }).skippedSuppressed);
  const subs = path.join(dir, 'subscriptions');
  write(path.join(subs, 'ignore'));
  write(path.join(subs, 'wrong.json'));
  const command = executable(path.join(root, 'receive'), 'require("fs").readFileSync(0)');
  for (const [idx, data] of [{ events: ['other'] }, { filter: { scopes: ['project'] } },
    { filter: { harnesses: ['pi'] } }, {}, { delivery: { transport: 'exec', command } }].entries()) {
    write(path.join(subs, idx + '.json'), JSON.stringify({ contract, id: String(idx), ...data }));
  }
  assert.equal(dispatchSpiContractEvent({ harness: 'codex', type: 'unknown' }, { env, sync: true }).dispatched.length, 1);
  assert.equal(dispatchSpiContractEvent({ type: 'other' }, { env }).dispatched.length, 1);
});

test('stale services, suppressed echo events and invalid subscriber destinations fail safely', t => {
  const { env, root } = sandbox(t);
  for (const platform of /** @type {const} */ (['linux', 'darwin'])) {
    const res = installWatcherService({ env, platform });
    assert.equal(res.activated, false);
    assert.equal(res.commandOutput, null);
  }
  const state = env.HARNESS_DETECTION_HOME;
  write(path.join(state, 'config.json'), '{"watcher":{"debounceMs":null}}');
  write(path.join(state, 'workspaces/index.json'), '{"workspaces":{"removed":{"repoRoot":"/nonexistent"}}}');
  assert.ok(collectWatchTargets({ harnesses: { fixture: { detected: true } } }, { env }).size > 0);
  const watcher = runWatcher({ env });
  watcher.close();
  const contract = 'harness-discovery@1';
  const dir = path.join(env.HARNESS_SPI_HOME, 'contracts', contract);
  write(path.join(dir, 'subscriptions/broken.json'), JSON.stringify({ contract, id: 'bad',
    delivery: { transport: 'exec', command: 'invalid\0name' } }));
  const bad = dispatchSpiContractEvent({ type: 'unknown' }, { env });
  assert.equal(bad.dispatched[0]?.ok, false);
  fs.rmSync(dir, { recursive: true });
  const command = executable(path.join(root, 'silent'), 'process.exit(0)');
  const file = path.join(state, 'subscribers/legacy.json');
  const subscriber = { id: 'legacy', command, events: ['*'], scopes: [], harnesses: ['*'] };
  write(file, JSON.stringify(subscriber));
  assert.equal(testSubscriber('legacy', null, { env }).ok, false);
  write(file, JSON.stringify({ ...subscriber, scopes: ['*'] }));
  const initial = dispatchEventToSubscribers({}, { env });
  assert.equal(initial.dispatched[0]?.ok, true);
  assert.equal(dispatchEventToSubscribers({}, { env }).dispatched.length, 0);
  assert.ok(dispatchEventToSubscribers({}, { env, sync: true }).dispatched[0]?.ok);
  write(file, JSON.stringify({ ...subscriber, id: 'broken', scopes: ['*'], command: 'bad\0path' }));
  assert.equal(dispatchEventToSubscribers({}, { env }).dispatched[0]?.ok, false);
  const statePath = write(path.join(state, 'watcher.json'), JSON.stringify({ pid: process.pid }));
  const signal = t.mock.method(process, 'kill', () => true);
  assert.ok(stopWatcher({ env }).stopped);
  assert.ok(!fs.existsSync(statePath));
  write(statePath, JSON.stringify({ pid: process.pid }));
  signal.mock.mockImplementation((/** @type {number} */ _pid, /** @type {string | number} */ sig) => {
    if (sig === 'SIGTERM') throw new Error('signal rejected');
    return true;
  });
  assert.equal(stopWatcher({ env }).ok, false);
});
