// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { handleJsonRpcMessage } from '../lib/mcp.mjs';
import { listModels, InvalidModelRequest } from '../lib/models/index.mjs';
import { localCapabilities, validCapabilities } from '../lib/models/capabilities.mjs';
import { normalize } from '../lib/models/normalize.mjs';
import { execute } from '../lib/models/transport.mjs';
import { registerHarnessDiscoveryProvider } from '../lib/spi.mjs';
import { runWatcher } from '../lib/watcher.mjs';
import { sandbox, executable, write, invoke } from './sandbox.mjs';

const cli = 'scripts/harness-detection.mjs';
const spi = 'scripts/spi-provider.mjs';
const secret = 'sk-do-not-return-this';
const fake = `
const fs = require('node:fs');
const args = process.argv.slice(2);
const input = fs.readFileSync(0,'utf8');
const send = data => console.log(JSON.stringify(data));
if (process.env.SENTINEL || process.cwd() === process.env.HOME) process.exit(42);
fs.appendFileSync(process.env.HOME+'/calls',JSON.stringify({args,input})+'\\n');
`;
const codex = { models: [
  { slug: 'visible', visibility: 'list', default_reasoning_level: 'medium', provider: 'local',
    supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'low' }], instructions: secret },
  { slug: 'hidden', visibility: 'hide', supported_reasoning_levels: [{ effort: 'high' }] },
  { slug: 'other', visibility: 'list', default_reasoning_level: 'max', supported_reasoning_levels: [{ effort: 'high' }] },
] };

test('CLI, Node, SPI and MCP share a private cache and return the same versioned results', async t => {
  const { env, root } = sandbox(t);
  env.SENTINEL = secret;
  const bin = executable(path.join(env.PATH, 'codex'), fake + 'send(' + JSON.stringify(codex) + ')');
  const ids = ['codex'];
  const req = { harnessIds: ids };
  const cold = await listModels({ ...req, mode: 'cache-only' }, { env });
  assert.equal(cold.harnesses[0]?.reason, 'cache-miss');
  assert.ok(!fs.existsSync(path.join(root, 'calls')));
  const [live, concurrent, dark] = await Promise.all([
    listModels(req, { env }), listModels(req, { env }), listModels({ ...req, icons: 'dark' }, { env }),
  ]);
  assert.equal(dark.harnesses[0]?.icon?.fallback, false);
  assert.ok(live.harnesses.every(row => !row.icon));
  assert.deepEqual(concurrent, live);
  const row = live.harnesses[0];
  assert.ok(row);
  assert.equal(row.freshness, 'live');
  assert.deepEqual(row.models.map(m => m.id), ['visible', 'other']);
  assert.deepEqual(row.models[0]?.effort, { status: 'reported', source: 'reasoning-levels', values: ['low', 'medium'], default: 'medium' });
  assert.equal(row.models[1]?.effort.default, null);
  assert.deepEqual(row.models[1]?.effort.values, ['high']);
  assert.equal(Date.parse(row.expiresAt ?? '') - Date.parse(row.observedAt ?? ''), 300000);
  const warm = await listModels(req, { env: { ...env, PATH: root + path.delimiter + env.PATH } });
  assert.deepEqual(warm, { ok: true, schemaVersion: 1, harnesses: [{ ...row, freshness: 'cached' }] });
  assert.deepEqual(JSON.parse(invoke(env, [cli, 'models', '--harnesses', 'codex'])), warm);
  const descriptor = registerHarnessDiscoveryProvider({ env }).descriptor;
  assert.ok(descriptor);
  assert.deepEqual(descriptor.features, JSON.parse(fs.readFileSync('capabilities.json', 'utf8')).provides[0].features);
  assert.deepEqual(descriptor.opRouting['list-models'], ['exec']);
  const wire = JSON.parse(invoke(env, [spi], JSON.stringify({ op: 'list-models', id: 'ade', params: req })));
  assert.equal(wire.contractVersion, '1.0.0');
  assert.equal(wire.id, 'ade');
  assert.deepEqual(wire.result, warm);
  const rpc = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'hd_list_models', arguments: { harness_ids: ids, mode: 'cache-only' } } });
  const mcp = JSON.parse(invoke(env, [cli, 'mcp'], rpc + '\n'));
  assert.deepEqual(mcp.result.structuredContent, warm);
  assert.deepEqual(JSON.parse(mcp.result.content[0].text), warm);
  const calls = () => fs.readFileSync(path.join(root, 'calls'), 'utf8').trim().split('\n');
  assert.equal(calls().length, 1);
  assert.equal(fs.existsSync(path.join(env.HARNESS_DETECTION_HOME, 'registry.json')), false);
  const dir = path.join(env.HARNESS_DETECTION_HOME, 'models-v1');
  const file = path.join(dir, fs.readdirSync(dir)[0] ?? '');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const raw = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(raw, /"icon"|"base64"/);
  assert.ok(!raw.includes(secret) && !raw.includes(root));
  const entry = JSON.parse(raw);
  entry.timestamp -= 301000;
  write(file, JSON.stringify(entry));
  assert.equal((await listModels({ ...req, mode: 'cache-only' }, { env })).harnesses[0]?.freshness, 'stale');
  assert.equal(calls().length, 1);
  assert.equal((await listModels(req, { env })).harnesses[0]?.freshness, 'live');
  entry.result.models[0].settings = secret;
  write(file, JSON.stringify(entry));
  assert.deepEqual(await listModels({ ...req, mode: 'cache-only' }, { env }), cold);
  write(file, '{');
  assert.deepEqual(await listModels({ ...req, mode: 'cache-only' }, { env }), cold);
  await listModels({ ...req, mode: 'refresh' }, { env });
  fs.utimesSync(bin, 0, 0);
  assert.deepEqual(await listModels({ ...req, mode: 'cache-only' }, { env }), cold);
  fs.unlinkSync(bin);
  assert.ok((await listModels(req, { env })).harnesses[0]?.binaries.length === 0);
  assert.equal(calls().length, 3);
});

test('fresh SPI definitions win over a stale daemon and cannot inject commands or leak settings', async t => {
  const { env, root } = sandbox(t);
  const registry = write(path.join(env.HARNESS_DETECTION_HOME, 'registry.json'), '{"detectedIds":[]}');
  const app = write(path.join(root, 'Test.app'));
  const provider = path.join(env.HARNESS_SPI_HOME, 'contracts/harness-catalog@1/providers/test.json');
  write(provider, JSON.stringify({ contract: 'harness-catalog@1', transport: 'static', static: {
    'list-definitions': { definitions: [
      { id: 'pi', binaries: ['pi'], metadata: { secret } },
      { id: 'custom', binaries: ['fake', '../codex'], metadata: { command: 'fake' } },
      { id: 'only-app', apps: { [process.platform]: [app] } },
      { id: 'only-config', globalPaths: { configDir: '~/.config-only' } },
      { id: 'missing' },
    ] },
  } }));
  write(path.join(root, '.config-only/settings.json'), secret);
  executable(path.join(env.PATH, 'fake'), fake + 'process.exit(2)');
  const system = path.join(root, 'node_modules/@earendil-works/pi-coding-agent');
  const pi = executable(path.join(system, 'dist/bundle/cli.js'), fake + `
    if (JSON.parse(input).type !== 'get_available_models') process.exit(3);
    send({type:'response',id:'hd',command:'get_available_models',success:true,data:{models:[
      {provider:'mlx',id:'repeated',reasoning:true,thinkingLevelMap:{high:null},baseUrl:'${secret}'},
      {provider:'another',id:'repeated',reasoning:true,thinkingLevelMap:{high:'high'}},
      {provider:'mlx',id:'basic',reasoning:false},
    ]}});`);
  fs.symlinkSync(pi, path.join(env.PATH, 'pi'));
  const helper = write(path.join(system, 'node_modules/@earendil-works/pi-ai/dist/models.js'),
    'exports.getSupportedThinkingLevels = m => !m.reasoning ? ["off"] : m.thinkingLevelMap.high ? ["low","high"] : ["low"];');
  const req = { harnessIds: ['pi', 'only-app', 'custom', 'missing', 'only-config'] };
  const result = await listModels(req, { env });
  const rows = new Map(result.harnesses.map(h => [h.id, h]));
  assert.equal(rows.get('only-app')?.installation, 'app');
  assert.equal(rows.get('only-config')?.installation, 'config-only');
  assert.equal(rows.get('custom')?.status, 'unsupported');
  assert.equal(rows.get('missing')?.installation, 'absent');
  assert.equal(rows.get('pi')?.catalogSource, 'spi-catalog');
  assert.deepEqual(rows.get('pi')?.models.map(m => [m.provider, m.effort.values]), [
    ['mlx', ['low']], ['another', ['low', 'high']], ['mlx', ['off']],
  ]);
  assert.ok(!JSON.stringify(result).includes(secret));
  assert.equal(fs.readFileSync(registry, 'utf8'), '{"detectedIds":[]}');
  const call = JSON.parse(fs.readFileSync(path.join(root, 'calls'), 'utf8'));
  for (const flag of ['--no-extensions', '--no-tools', '--no-session', '--no-mcp']) assert.ok(call.args.includes(flag));
  assert.deepEqual(JSON.parse(call.input), { id: 'hd', type: 'get_available_models' });
  assert.match(invoke(env, ['lib/models/pi-levels.mjs', pi], '[{"reasoning":false}]'), /off/);
  assert.equal((await listModels(req, { env })).harnesses.find(h => h.id === 'pi')?.freshness, 'cached');
  fs.unlinkSync(helper);
  const degraded = await listModels({ ...req, mode: 'refresh' }, { env });
  assert.deepEqual(degraded.harnesses.find(h => h.id === 'pi')?.models.map(m => m.effort.status),
    ['unreported', 'unreported', 'unsupported']);
});

test('safe native probes separate providers, model-specific choices, unknown variants, local inventory and sign-out', async t => {
  const { env, root } = sandbox(t);
  executable(path.join(env.PATH, 'claude'), fake + `
    if (!args.includes('--safe-mode') || !args.includes('user') || !args.includes('--strict-mcp-config') ||
        !args.includes('--no-session-persistence') || !args.includes('--disable-slash-commands') ||
        args[args.indexOf('--tools')+1]!=='' || !JSON.parse(args.at(-1)).disableAllHooks) process.exit(8);
    send({type:'system'});
    send({type:'control_response',response:{request_id:'hd',subtype:'success',response:{models:[
      {value:'one',resolvedModel:'one[1m]',supportsEffort:true,supportedEffortLevels:['low','high']},
      {value:'two',supportsEffort:false,description:'${secret}'}, {value:'three',supportsEffort:true}
    ]}}});`);
  executable(path.join(env.PATH, 'kiro-cli'), fake + `console.error('Not logged in. ${secret}'); process.exit(1)`);
  executable(path.join(env.PATH, 'gemini'), fake + `send({models:[{modelId:'auto',description:'${secret}'}]})`);
  executable(path.join(env.PATH, 'opencode'), fake + `
    if (!args.includes('--standalone')) process.exit(3);
    if(args[0]==='plugin') console.log('No plugins found');
    else if (!process.env.XDG_CONFIG_HOME) send({data:[
      {modelID:'same',providerID:'mlx',enabled:true,settings:{apiKey:'${secret}'},variants:[{id:'low'},{id:'fast'}]},
      {modelID:'same',providerID:'omlx',enabled:true,variants:[{id:'quality'}]},
      {modelID:'disabled',providerID:'test',enabled:false}
    ]});`);
  executable(path.join(env.PATH, 'lms'), fake + `send(args[0]==='daemon'?{status:'running'}:[{modelKey:'local',type:'embedding',path:'${secret}'}])`);
  const req = { harnessIds: ['claude', 'kiro', 'gemini-cli', 'opencode', 'lmstudio'] };
  const result = await listModels(req, { env });
  const rows = new Map(result.harnesses.map(h => [h.id, h]));
  assert.equal(rows.get('kiro')?.status, 'signed-out');
  assert.equal(rows.get('gemini-cli')?.models[0]?.effort.status, 'unreported');
  assert.equal(rows.get('lmstudio')?.kind, 'local');
  assert.equal(rows.get('lmstudio')?.models[0]?.type, 'embedding');
  assert.equal(rows.get('claude')?.models[0]?.resolvedId, 'one[1m]');
  assert.deepEqual(rows.get('claude')?.models.map(m => m.effort.status), ['reported', 'unsupported', 'unreported']);
  assert.deepEqual(rows.get('opencode')?.models.map(m => [m.provider, m.variants, m.effort.values]), [
    ['mlx', ['low', 'fast'], ['low']], ['omlx', ['quality'], []],
  ]);
  assert.ok(!JSON.stringify(result).includes(secret));
  const calls = fs.readFileSync(path.join(root, 'calls'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(calls.filter(c => c.input).map(c => JSON.parse(c.input)), [
    { type: 'control_request', request_id: 'hd', request: { subtype: 'initialize' } },
  ]);
  for (const h of (await listModels(req, { env })).harnesses) assert.equal(h.freshness, 'cached');
});

test('malformed replies, auth errors and unsafe identifiers fail closed without inventing efforts', () => {
  for (const value of ['bad', '{}', '[null]', '[{}]', '[{"visibility":"list","slug":"sk-test"}]',
    '[{"visibility":"list","slug":"https://host/token"}]', '[{"visibility":"list","slug":"name","supported_reasoning_levels":1}]']) {
    const bad = normalize('codex.debug.models', { ok: true, value });
    assert.equal(bad.reason, 'invalid-response');
    assert.deepEqual(bad.models, []);
  }
  assert.equal(normalize('opencode.model.list', { ok: true, value: '{"data":[{"modelID":"x"}]}' }).reason, 'invalid-response');
  assert.equal(normalize('opencode.model.list', { ok: true, value: '{"data":[{"enabled":true}]}' }).reason, 'invalid-response');
  assert.equal(normalize('opencode.models', { ok: true, value: 'not a route' }).reason, 'invalid-response');
  assert.equal(normalize('pi.list-models', { ok: true, value: 'bad header' }).reason, 'invalid-response');
  assert.equal(normalize('pi.get_available_models', { ok: true, value: '\n{"type":"response","id":"wrong"}' }).reason, 'invalid-response');
  assert.equal(normalize('kiro.list-models', { ok: true, value: '["first",{"id":"two"},{"name":"third"}]' }).models.length, 3);
  assert.equal(normalize('gemini.list-models', { ok: true, value: '[]' }).status, 'unreported');
  assert.equal(normalize('claude.initialize', { ok: true, value: '{"type":"control_response","response":{"request_id":"other"}}' }).reason, 'invalid-response');
  assert.equal(normalize('opencode.models', { ok: true, value: 'local/one/two' }).models[0]?.id, 'one/two');
  assert.equal(normalize('ollama.tags', { ok: true, value: '{"models":[{"name":"llm:4b"}]}' }).models[0]?.id, 'llm:4b');
});

test('bounded subprocess output, timeouts, empty stdin, spawn errors and nonzero exits', async t => {
  const { root: cwd, env } = sandbox(t);
  const opts = { command: process.execPath, env, cwd, timeoutMs: 2000 };
  assert.deepEqual(await execute({ ...opts, command: '/nonexistent', args: [] }), { ok: false, reason: 'failed' });
  assert.deepEqual(await execute({ ...opts, args: ['-e', 'setInterval(()=>{},5000)'], timeoutMs: 60 }), { ok: false, reason: 'timeout' });
  assert.deepEqual(await execute({ ...opts, args: ['-e', 'console.log("x".repeat(5000000))'] }), { ok: false, reason: 'output-limit' });
  assert.deepEqual(await execute({ ...opts, args: ['-e', 'console.error("private");process.exit(1)'] }), { ok: false, reason: 'failed' });
  assert.deepEqual(await execute({ ...opts, args: ['-e', 'console.log("please log in")'] }), { ok: false, reason: 'signed-out' });
});

test('fallback probes, plugin isolation and stopped local engines never start a session', async t => {
  const { env, root } = sandbox(t);
  executable(path.join(env.PATH, 'pi'), fake + `
    if (args.includes('--list-models')) console.log('provider model context thinking\\nlocal test 32K yes');
    else console.log('malformed')`);
  executable(path.join(env.PATH, 'opencode'), fake + `
    if (args[0]==='plugin') console.log('plugin configured');
    else if(args[0]==='models' && process.env.XDG_CONFIG_HOME===process.cwd()) console.log('route/model');
    else process.exit(2)`);
  executable(path.join(env.PATH, 'lms'), fake + `send({status:'stopped'})`);
  const req = { harnessIds: ['pi', 'opencode', 'lmstudio'] };
  const rows = (await listModels(req, { env })).harnesses;
  assert.equal(rows.find(r => r.id === 'lmstudio')?.reason, 'offline');
  assert.ok(!fs.readFileSync(path.join(root, 'calls'), 'utf8').includes('"ls"'));
  assert.equal(rows.find(r => r.id === 'opencode')?.scope, 'isolated');
  assert.equal(rows.find(r => r.id === 'opencode')?.source, 'opencode.models');
  assert.equal(rows.find(r => r.id === 'pi')?.source, 'pi.list-models');
  assert.equal(rows.find(r => r.id === 'pi')?.models[0]?.effort.status, 'unreported');
  assert.ok((await listModels(req, { env })).harnesses.every(h => h.freshness === 'cached'));
  executable(path.join(env.PATH, 'lms'), fake + `console.log('bad')`);
  assert.equal((await listModels({ harnessIds: ['lmstudio'], mode: 'refresh' }, { env })).harnesses[0]?.reason, 'failed');
});

test('invalid filters cannot accidentally probe everything and passive scans do not run CLIs', async t => {
  const { env, root } = sandbox(t);
  executable(path.join(env.PATH, 'codex'), fake + 'process.exit(1)');
  for (const harnessIds of [[], ['unknown'], ['../codex']]) {
    await assert.rejects(listModels({ harnessIds }, { env }), InvalidModelRequest);
  }
  for (const args of [['--harnesses'], ['--mode=a'], ['--mode', 'refresh', '--mode', 'auto'], ['--bogus', 'codex']]) {
    assert.match(invoke(env, [cli, 'models', ...args], '', 1), /Expected models/);
  }
  assert.equal(JSON.parse(invoke(env, [spi], '{"op":"list-models","params":{"mode":"invalid"}}')).error.code, 'INVALID_PARAMS');
  for (const args of [null, { harness_ids: ['not,one'] }, { other: true }, { mode: 3 }, { harness_ids: [] }]) {
    const result = JSON.parse(invoke(env, [cli, 'mcp'], JSON.stringify({
      id: 2, method: 'tools/call', params: { name: 'hd_list_models', arguments: args },
    })));
    assert.equal(result.result.isError, true);
  }
  await handleJsonRpcMessage({ id: 1, method: 'tools/call', params: { name: 'hd_status' } }, { env });
  fs.unlinkSync(path.join(env.HARNESS_DETECTION_HOME, 'registry.json'));
  assert.ok(JSON.parse(invoke(env, [cli, 'status'])).ok);
  runWatcher({ env }).close();
  assert.equal(fs.existsSync(path.join(root, 'calls')), false);
});

test('Ollama is fixed to local tags and metadata, with no redirects, model loads or CLI execution', async t => {
  const http = (await import('node:http')).default;
  const { env } = sandbox(t);
  executable(path.join(env.PATH, 'ollama'), 'process.exit(42)');
  let status = 200;
  let body = JSON.stringify({ models: [{ model: 'q:small', details: secret }] });
  const server = http.createServer((req, res) => {
    if (req.url === '/api/show') {
      assert.equal(req.method,'POST');
      assert.equal(req.headers.authorization,undefined);
      let input = '';
      req.on('data', chunk => { input += chunk; });
      req.on('end', () => {
        const {model} = JSON.parse(input);
        if (model === 'broken') return res.end('{');
        if (model === 'unsupported') { res.writeHead(404); return res.end(); }
        if (model === 'empty') return res.end('{}');
        return res.end(JSON.stringify({capabilities:['completion','tools'], template:secret,
          model_info:{'general.architecture':'local','local.context_length':8192}}));
      });
      return;
    }
    assert.equal(req.url, '/api/tags');
    assert.equal(req.method, 'GET');
    assert.equal(req.headers.authorization, undefined);
    res.writeHead(status, { Location: '/redirect' });
    res.end(body);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(true)));
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const request = http.request;
  t.mock.method(http, 'request', (/** @type {string} */ url, /** @type {import('node:http').RequestOptions} */ options,
    /** @type {(response: import('node:http').IncomingMessage) => void} */ callback) => {
    assert.match(url, /^http:\/\/127\.0\.0\.1:11434\/api\/(tags|show)$/);
    return request('http://127.0.0.1:' + address.port + new URL(url).pathname, options, callback);
  });
  const query = async () => (await listModels({ harnessIds: ['ollama'], mode: 'refresh' }, { env })).harnesses[0];
  const item = await query();
  assert.equal(item?.models[0]?.id, 'q:small');
  assert.equal(item?.scope, 'local');
  assert.deepEqual(item?.models[0]?.capabilities,{kind:'chat',tools:true,vision:false,contextWindow:8192});
  assert(!JSON.stringify(item).includes(secret));
  body = JSON.stringify({models:['broken','unsupported','empty'].map(model => ({model}))});
  assert.deepEqual((await query())?.models.map(m => m.capabilities.kind),['unknown','unknown','unknown']);
  status = 302;
  assert.equal((await query())?.reason, 'offline');
  status = 200;
  body = 'x'.repeat(5000000);
  assert.equal((await query())?.reason, 'output-limit');
  server.close();
  assert.equal((await query())?.reason, 'offline');
});

test('short-lived failures are reusable, stale or invalid cache records never turn into live data', async t => {
  const { env } = sandbox(t);
  executable(path.join(env.PATH, 'gemini'), fake + 'send([])');
  const req = { harnessIds: ['gemini-cli'] };
  const cold = (await listModels(req, { env })).harnesses[0];
  assert.ok(cold?.expiresAt && cold.observedAt);
  assert.equal(Date.parse(cold.expiresAt) - Date.parse(cold.observedAt), 30000);
  const dir = path.join(env.HARNESS_DETECTION_HOME, 'models-v1');
  const file = path.join(dir, fs.readdirSync(dir)[0] ?? '');
  const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
  const query = async () => (await listModels({ ...req, mode: 'cache-only' }, { env })).harnesses[0];
  assert.equal((await query())?.status, 'unreported');
  for (const reason of ['timeout', 'invalid-response', 'failed', 'offline', 'output-limit']) {
    write(file, JSON.stringify({ ...entry, result: { ...entry.result, reason, status: 'unavailable' } }));
    assert.equal((await query())?.reason, reason);
  }
  for (const bad of [{ timestamp: Date.now() + 50000 }, { schemaVersion: 9 },
    { result: { ...entry.result, source: 'pi.list-models' } }, { result: { ...entry.result, reason: secret } }]) {
    write(file, JSON.stringify({ ...entry, ...bad }));
    assert.equal((await query())?.reason, 'cache-miss');
  }
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  assert.equal((await query())?.reason, 'cache-miss');
  assert.equal((await listModels(req, { env })).harnesses[0]?.status, 'unreported');
});

test('Pi helper rejects arbitrary module locations, invalid input and missing runtime support', t => {
  const { root, env } = sandbox(t);
  const worker = 'lib/models/pi-levels.mjs';
  assert.equal(invoke(env, [worker]), '');
  const pi = path.join(root, '@mariozechner/pi-coding-agent/dist/cli.js');
  const file = write(path.join(root, '@mariozechner/pi-ai/dist/models.js'), 'exports.getSupportedThinkingLevels = () => ["a"];');
  assert.equal(invoke(env, [worker, pi], '{}'), '');
  assert.equal(invoke(env, [worker, pi], '[null]'), '[null]');
  fs.unlinkSync(file);
  assert.equal(invoke(env, [worker, pi], '[]', 1), '');
});

test('native lists require explicit provider IDs and bound the size of model collections', () => {
  const bad = normalize('pi.get_available_models', { ok: true, value: JSON.stringify({
    type: 'response', success: true, id: 'hd', command: 'get_available_models', data: { models: [{ id: 'orphan' }] },
  }) });
  assert.equal(bad.reason, 'invalid-response');
  assert.equal(normalize('gemini.list-models', { ok: true, value: '["auto"]' }).models[0]?.id, 'auto');
  assert.equal(normalize('gemini.list-models', { ok: true, value: JSON.stringify(Array(4097).fill('one')) }).reason, 'invalid-response');
  const routes = normalize('opencode.model.list', { ok: true, value: JSON.stringify({ data: [
    { providerID: 'local', modelID: 'first', enabled: true },
    { providerID: 'local', modelID: 'second', enabled: true, variants: [null, { id: 'unknown' }] },
  ] }) });
  assert.deepEqual(routes.models.map(m => m.effort.values), [[], []]);
  const invalid = { visibility: 'list', slug: 'model', supported_reasoning_levels: [null] };
  assert.equal(normalize('codex.debug.models', { ok: true, value: JSON.stringify([invalid]) }).models[0]?.effort.status, 'unreported');
});

test('failed preflights never trigger additional commands or reveal diagnostics', async t => {
  const { root, env } = sandbox(t);
  for (const bin of ['lms', 'opencode']) executable(path.join(env.PATH, bin), fake + 'console.log("not signed in");process.exit(1)');
  const request = { harnessIds: ['lmstudio', 'opencode'] };
  assert.deepEqual((await listModels(request, { env })).harnesses.map(row => row.status), ['signed-out', 'signed-out']);
  assert.equal(fs.readFileSync(path.join(root, 'calls'), 'utf8').trim().split('\n').length, 2);
  executable(path.join(env.PATH, 'pi'), fake + 'send({type:"response",id:"hd",command:"get_available_models",success:true,data:{models:[null]}})');
  const pi = await listModels({ harnessIds: ['pi'] }, { env });
  assert.equal(pi.harnesses[0]?.reason, 'invalid-response');
});

test('capabilities preserve source evidence without guessing from model names or leaking metadata', () => {
  const cases = /** @type {const} */ ([
    ['codex.debug.models', [{slug:'alpha',visibility:'list',context_window:128000,input_modalities:['text','image']}],
      {kind:'chat',contextWindow:128000,vision:true,tools:null}],
    ['pi.get_available_models',{type:'response',id:'hd',command:'get_available_models',success:true,
      data:{models:[{id:'alpha',provider:'one',type:'chat',contextWindow:65536,input:['text'],supportsTools:true}]}},
      {kind:'chat',contextWindow:65536,vision:false,tools:true}],
    ['pi.get_available_models',{type:'response',id:'hd',command:'get_available_models',success:true,
      data:{models:[{id:'alpha',provider:'one',api:'anthropic-messages',input:['text']}]}},
      {kind:'chat',contextWindow:null,vision:false,tools:null}],
    ['lms.ls',[{modelKey:'alpha',type:'embedding',maxContextLength:2048,vision:false,trainedForToolUse:false}],
      {kind:'embedding',contextWindow:2048,vision:false,tools:false}],
    ['lms.ls',[{modelKey:'alpha',type:'llm',capabilities:{imageInput:true,toolcall:true}}],
      {kind:'chat',contextWindow:null,vision:true,tools:true}],
    ['gemini.list-models',[{id:'alpha',type:'embeddings',inputTokenLimit:4096}],
      {kind:'embedding',contextWindow:4096,vision:null,tools:null}],
    ['ollama.tags',[{name:'chat',contextWindow:-3,vision:secret,capabilities:{tools:secret,input:[null]}}],
      {kind:'unknown',contextWindow:null,vision:null,tools:null}],
    ['kiro.list-models',['auto'],{kind:'chat',contextWindow:null,vision:null,tools:null}],
  ]);
  for (const [source, rows, expected] of cases) {
    const result = normalize(source,{ok:true,value:JSON.stringify(rows)});
    assert.deepEqual(result.models[0]?.capabilities,expected);
    assert(!JSON.stringify(result).includes(secret));
  }
});

test('local metadata distinguishes non-chat tasks and rejects invalid cached capabilities', () => {
  for (const kind of ['embedding','decision','unknown']) {
    const result = localCapabilities({capabilities:[kind,'vision']});
    assert.equal(result?.kind,kind);
    assert(validCapabilities(result));
    for (const corrupt of [{tools:1},{vision:'false'},{kind:'invalid'},{contextWindow:0},{extra:secret}]) {
      assert(!validCapabilities({...result,...corrupt}));
    }
  }
  for (const capabilities of [[],[1],null]) assert.equal(localCapabilities({capabilities}),null);
  const rows = [{enabled:true,modelID:'x',providerID:'one',capabilities:{tools:true,output:['text']}}];
  assert.equal(normalize('opencode.model.list',{ok:true,value:JSON.stringify({data:rows})}).models[0]?.capabilities.kind,'chat');
});
