// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadMergedCatalog, normalizeHarnessDescriptor, registerCustomHarness, removeCustomHarness,
  updateRemoteCatalog, validateHarnessDescriptor } from '../lib/catalog.mjs';
import { discoverUnknownHarnesses } from '../lib/discover.mjs';
import { appendEvent, isPathSuppressed, readEvents, writeSuppressionToken } from '../lib/events.mjs';
import { expandHome, loadConfig, resolveDetectionHome, resolveHomeDir, sanitizeId, saveConfig, sha256File } from '../lib/paths.mjs';
import { getDetectedHarnesses, readHarnessRegistry, readWorkspaceHarnesses, resolveSharedDetectionHome } from '../lib/reader.mjs';
import { auditReposForHarnessDetection, scanSingleRepoForDetection } from '../lib/repo-auditor.mjs';
import { scanSystem, scanWorkspace, probeHarness } from '../lib/scanner.mjs';
import { findExecutableOnPath, remapPathUnderConfigOverride } from '../lib/models/installation.mjs';
import { executable, sandbox, write } from './sandbox.mjs';

test('catalog validation, merging, rejection, local dry runs and transport failures', async t => {
  const { root, env } = sandbox(t);
  const good = { id: 'fixture', displayName: 'Fixture', capabilities: {} };
  for (const invalid of [null, { category: 'invalid' }, { capabilities: { plugins: 1 } }, { binaries: {} },
    { binaries: [{}] }, { globalPaths: [] }, { adapter: 1 }, { metadata: 'invalid' }]) {
    assert.equal(validateHarnessDescriptor(invalid ? { ...good, ...invalid } : invalid).ok, false);
  }
  assert.equal(normalizeHarnessDescriptor({ id: 'x' }).displayName, 'x');
  assert.equal(registerCustomHarness({}, { env }).ok, false);
  const bundledPath = write(path.join(root, 'test.json'));
  assert.equal(loadMergedCatalog({ env, bundledPath }).catalogVersion, '1.0.0');
  const spec = { displayName: 'Test', binaries: [{ name: 'test' }], notes: 'local' };
  assert.ok(registerCustomHarness(spec, { env, alsoUpdateBundledAt: bundledPath }).ok);
  write(bundledPath, '{"harnesses":[]}');
  for (let i = 0; i < 2; i++) {
    assert.equal(registerCustomHarness(spec, { env, alsoUpdateBundledAt: bundledPath }).bundledUpdated, true);
  }
  assert.equal(JSON.parse(fs.readFileSync(bundledPath, 'utf8')).harnesses.length, 1);
  write(path.join(env.HARNESS_DETECTION_HOME, 'custom-harnesses/a.txt'));
  assert.ok(loadMergedCatalog({ env, bundledPath }).byId.has('test'));
  assert.equal(removeCustomHarness('missing', { env }).ok, false);
  const url = 'https://example.invalid/models';
  const fetchImpl = async () => Response.json({ harnesses: [good, {}] });
  const dry = await updateRemoteCatalog({ env, dryRun: true, fetchImpl });
  assert.equal(dry.invalidCount, 1);
  assert.equal(dry.validCount, 1);
  assert.ok(!fs.existsSync(path.join(env.HARNESS_DETECTION_HOME, 'catalog-cache.json')));
  assert.equal((await updateRemoteCatalog({ env, url, fetchImpl: async () => new Response('', { status: 503 }) })).ok, false);
  assert.equal((await updateRemoteCatalog({ env, url, fetchImpl: async () => Response.json({}) })).ok, false);
});

test('reader isolation, broken files, alternate homes and bounded event retention', t => {
  const { env, root } = sandbox(t);
  const xdg = { XDG_CONFIG_HOME: root };
  assert.equal(resolveSharedDetectionHome(xdg), resolveDetectionHome(xdg));
  assert.equal(resolveSharedDetectionHome({}), path.join(os.homedir(), '.config/harness-detection'));
  assert.equal(resolveHomeDir({ USERPROFILE: root }), root);
  assert.equal(resolveHomeDir({}), os.homedir());
  assert.equal(expandHome('~', env), root);
  assert.equal(expandHome('', env), '');
  assert.equal(sanitizeId(undefined), '');
  assert.equal(sha256File(root), null);
  assert.equal(getDetectedHarnesses(env), null);
  assert.equal(readWorkspaceHarnesses(root, env), null);
  const state = env.HARNESS_DETECTION_HOME;
  write(path.join(state, 'registry.json'), '{');
  assert.equal(readHarnessRegistry(env), null);
  const ws = scanWorkspace(root, { env });
  assert.ok(ws.file);
  write(ws.file, '{');
  assert.equal(readWorkspaceHarnesses(root, env), null);
  write(path.join(state, 'config.json'), '{"watcher":{"maxEvents":50}}');
  assert.ok(loadConfig(env).audit.defaultRepoRoots.length);
  for (let i = 0; i < 52; i++) appendEvent({ meta: { index: i } }, { env });
  const item = appendEvent({ harness: 'pi', type: 'catalog_updated', scope: 'project' }, { env });
  fs.appendFileSync(path.join(state, 'events.jsonl'), 'bad\n');
  assert.equal(readEvents({ env, limit: 0 }).length, 50);
  assert.deepEqual(readEvents({ env, type: item.type, scope: item.scope, harness: 'pi' }), [item]);
  assert.deepEqual(readEvents({ env, type: 'not-found' }), []);
  assert.deepEqual(readEvents({ env, scope: 'other' }), []);
  assert.deepEqual(readEvents({ env, since: '2999-01-01' }), []);
  const dir = path.join(state, '.suppressions');
  write(path.join(dir, 'ignored'));
  const expired = write(path.join(dir, 'expired.json'), '{"expiresAt":1}');
  assert.equal(isPathSuppressed(null, { env }), false);
  assert.ok(!fs.existsSync(expired));
  assert.equal(writeSuppressionToken('', { env }).owner, 'consumer');
  assert.ok(isPathSuppressed(root, { env }));
  assert.ok(saveConfig(loadConfig(env), env).watcher);
});

test('scanner extracts only MCP names, watches targeted config overrides and emits file changes', t => {
  const { env, root } = sandbox(t);
  const dir = path.join(root, 'overridden');
  env.CODEX_HOME = dir;
  const scan = () => scanSystem({ env, emitEvents: true, harnessIds: ['codex', 'fixture'], includeUnknown: false });
  const config = path.join(root, '.fixture');
  const descriptor = {
    id: 'fixture', displayName: 'Fixture', capabilities: {}, binaries: [{ name: 'fixture' }],
    globalPaths: { configDir: '~/.fixture', altConfigDirs: ['~/.other'], pluginsDirs: ['~/.fixture/plugins'],
      settingsFiles: ['~/.fixture/plugins.json'], mcpConfigFiles: ['~/.fixture/one.json', '~/.fixture/two.json'] },
  };
  assert.ok(registerCustomHarness(descriptor, { env }).ok);
  scan();
  const bin = executable(path.join(env.PATH, 'fixture'), 'console.log("fixture 3")');
  const home = write(path.join(root, '.other'));
  const plugin = path.join(config, 'plugins/pkg');
  write(path.join(plugin, '.codex-plugin/plugin.json'), '{"name":"pkg","version":"1"}');
  write(path.join(config, 'plugins/cache/.ignore'));
  write(path.join(config, 'plugins/file'));
  write(path.join(config, 'plugins/other/manifest.json'));
  write(path.join(config, 'plugins/installed_plugins.json'), JSON.stringify({
    plugins: { 'pkg@source': [{ installPath: plugin }], 'x@source': { installPath: '/x' }, missing: [] },
  }));
  write(path.join(config, 'plugins.json'), JSON.stringify({ entries: [{}, { path: 'plugins/pkg' }, { path: 'live' }] }));
  write(path.join(config, 'live/plugin.json'), '{"name":"live"}');
  write(path.join(config, 'one.json'), '{"mcp":{"servers":{"one":{}}}}');
  write(path.join(config, 'two.json'), '{"servers":{"two":{}}}');
  const toml = write(path.join(dir, 'config.toml'), '[mcp_servers.local]\nsecret="never"');
  const instructions = write(path.join(dir, 'AGENTS.md'));
  const rules = write(path.join(dir, 'rules/nested/test.rules'));
  write(path.join(dir, 'rules/.hidden.rules'));
  write(path.join(dir, 'rules/a/b/c/d/e/omit.rules'));
  fs.symlinkSync(instructions, path.join(dir, 'AGENTS.override.md'));
  write(path.join(env.HARNESS_DETECTION_HOME, 'watcher.json'), '{"pid":1}');
  const result = scan();
  assert.equal(JSON.parse(fs.readFileSync(path.join(env.HARNESS_DETECTION_HOME, "registry.json"), "utf8")).harnesses.fixture.version, 'fixture 3');
  assert.ok(result.emittedEvents.some(e => e.type === 'harness_installed'));
  assert.ok(result.emittedEvents.some(e => e.type === 'policy_file_changed'));
  const catalog = loadMergedCatalog({ env });
  const detail = probeHarness(catalog.byId.get('fixture'), { env });
  assert.deepEqual(detail.configuredMcpServers, ['one', 'two']);
  assert.deepEqual(detail.installedPlugins.map(p => p.name).sort(), ['live', 'missing', 'other', 'pkg', 'pkg@source', 'x@source']);
  assert.deepEqual(probeHarness(catalog.byId.get('codex'), { env }).configuredMcpServers, ['local']);
  assert.equal(remapPathUnderConfigOverride('~', '', '', env), root);
  assert.equal(remapPathUnderConfigOverride('~', '~', dir, env), dir);
  assert.equal(findExecutableOnPath('fixture', { Path: env.PATH })?.path, bin);
  assert.equal(findExecutableOnPath('missing', {}), null);
  fs.mkdirSync(path.join(env.PATH, 'not-a-file'));
  assert.equal(findExecutableOnPath('not-a-file', env), null);
  assert.equal(sha256File(toml)?.length, 64);
  write(instructions, '# changed');
  write(rules, 'changed');
  const changed = scan().emittedEvents;
  assert.ok(changed.some(e => e.type === 'instruction_file_changed'));
  assert.ok(changed.some(e => e.type === 'policy_file_changed'));
  fs.rmSync(config, { recursive: true });
  fs.unlinkSync(home);
  fs.unlinkSync(bin);
  assert.ok(scan().emittedEvents.some(e => e.type === 'harness_removed'));
  const repo = path.join(root, 'workspace');
  assert.equal(scanWorkspace(repo, { env }).ok, false);
  write(path.join(repo, '.codex/rules/one.rules'));
  write(path.join(repo, '.project/mcp.json'));
  assert.ok(scanWorkspace(repo, { env }).workspace?.unknownCandidates.length);
  write(path.join(repo, 'AGENTS.md'));
  assert.equal(scanWorkspace(repo, { env, emitEvents: true }).emittedEvents?.[0]?.type, 'workspace_changed');
});

test('heuristic and fleet discovery handle weak signals, duplicate roots, priorities and ignored paths', t => {
  const { root, env } = sandbox(t);
  write(path.join(root, '.weak/a.mdc'));
  write(path.join(root, '.medium/hooks.json'));
  write(path.join(root, '.medium/foo-instructions.md'));
  write(path.join(root, '.low/mcp.json'));
  write(path.join(root, '.---/mcp.json'));
  const result = discoverUnknownHarnesses({ env });
  assert.deepEqual(result.candidates.map(c => c.confidence), ['medium', 'low']);
  const repos = path.join(root, 'GitHub');
  for (const name of ['zeta', 'alpha', 'nested/project', '_ignored', '.ignored', 'nested/.ignored', 'nested/_ignored']) {
    const repo = path.join(repos, name);
    write(path.join(repo, '.git/HEAD'));
    write(path.join(repo, 'file.js'), 'process.env.CODEX_HOME');
    write(path.join(repo, 'test/example.js'), 'process.env.CODEX_HOME');
    write(path.join(repo, 'a/b/c/d/e/f/too-deep.js'), 'process.env.CODEX_HOME');
  }
  write(path.join(repos, 'nested/pkg/package.json'));
  write(path.join(repos, 'nested/file'));
  write(path.join(repos, 'nested/non-repo/file'));
  write(path.join(repos, 'file'));
  const plugins = path.join(root, '.codex/plugins');
  for (const name of ['other', 'cache', 'marketplaces', '.hidden']) {
    write(path.join(plugins, name, '.antigravity-plugin/plugin.json'));
    write(path.join(plugins, name, 'index.js'), 'process.env.CODEX_HOME\n'.repeat(7));
  }
  write(path.join(plugins, 'ignored'));
  const audit = auditReposForHarnessDetection({ env, roots: [repos, path.join(repos, 'alpha')] });
  assert.deepEqual(audit.repos.map(r => r.name), ['other', 'alpha', 'project', 'zeta']);
  assert.equal(audit.repos[0]?.priority, 'high');
  assert.equal(scanSingleRepoForDetection(path.join(root, 'harness-detection')), null);
});

test('legacy descriptors tolerate absent optional paths and unusable version reporters', async t => {
  const { root, env } = sandbox(t);
  const minimal = { id: 'legacy', displayName: 'Legacy', globalPaths: {}, projectPaths: {}, capabilities: {} };
  assert.equal(probeHarness(minimal, { env }).detected, false);
  executable(path.join(env.PATH, 'quiet'), 'process.exit(1)');
  executable(path.join(env.PATH, 'invalid'), 'process.exit(1)');
  const bins = [{ name: 'quiet' }, { name: 'invalid', versionArgs: ['a\0b'] }];
  const result = probeHarness({ ...minimal, binaries: bins, globalPaths: { settingsFiles: ['~/.legacy/plugins.json'] } }, { env });
  assert.deepEqual(result.binaries.map(b => b.version), [null, null]);
  write(path.join(root, '.legacy/plugins.json'));
  const desc = { ...minimal, globalPaths: { pluginsDirs: ['~/.legacy', '~/.legacy'], settingsFiles: ['~/.legacy/plugins.json'] } };
  write(path.join(root, '.legacy/plugins/manifest.json'));
  write(path.join(root, '.legacy/installed_plugins.json'), '{"plugins":{"x":[{"installPath":"test"}]}}');
  assert.deepEqual(probeHarness(desc, { env }).installedPlugins.map(entry => entry.name), ['plugins', 'x']);
  const repo = path.join(root, 'empty');
  fs.mkdirSync(repo);
  const ws = scanWorkspace(repo, { env });
  assert.ok(ws.file);
  write(ws.file);
  assert.deepEqual(scanWorkspace(repo, { env, emitEvents: true }).emittedEvents, []);
  write(path.join(env.HARNESS_DETECTION_HOME, 'harnesses/codex.json'));
  write(path.join(env.HARNESS_DETECTION_HOME, 'registry.json'));
  write(path.join(env.HARNESS_DETECTION_HOME, 'config.json'), '{"watcher":{"maxEvents":null},"audit":{}}');
  write(path.join(root, '.newagent/mcp.json'));
  write(path.join(root, '.another/mcp.json'));
  const readOnly = { ...env, HARNESS_SPI_HOME: write(path.join(root, 'file')) };
  const scan = scanSystem({ env: readOnly, emitEvents: true, skipVersionExec: true });
  assert.equal(scan.spiRegistration, null);
  assert.equal(scan.registry.unknownCandidates.length, 2);
  assert.equal(scan.registry.unknownCandidates[0]?.id, 'another');
  assert.equal((await updateRemoteCatalog({ env, fetchImpl: null })).ok, false);
});
