// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { handleJsonRpcMessage } from '../lib/mcp.mjs';
import { modelTool } from '../lib/models/tool.mjs';
import { resourceIcon } from '../lib/models/icons.mjs';
import { listModels, verifyGeneration } from '../lib/models/index.mjs';
import { executable, sandbox } from './sandbox.mjs';

const ids = ['codex'];
const fixture = `
require('node:fs').appendFileSync(process.env.HOME+'/calls','codex\\n');
setTimeout(()=>console.log(JSON.stringify({models:[
  {slug:'alpha',visibility:'list',provider:'one'},
  {slug:'alpha',visibility:'list',provider:'two'},
  {slug:'beta',visibility:'list'}
]})),80);`;

test('compact views preserve routes and resolve immutable icons independently', async t => {
  const { root, env } = sandbox(t);
  executable(path.join(env.PATH,'codex'), fixture);
  const args = /** @type {const} */ ({ harness_ids: ids, icons:'dark', mode:'cache-only' });
  const miss = await modelTool({ harness_ids: ids, view:'summary' }, env);
  assert.deepEqual(miss.structuredContent.harnesses, [{ id:'codex', status:'unreported', freshness:'none', count:0 }]);
  assert(!fs.existsSync(path.join(root,'calls')));
  const live = await modelTool({ ...args, view:'picker', mode:'refresh' }, env);
  assert.equal(live.structuredContent.harnesses[0]?.freshness,'live');
  const legacy = await modelTool(args, env);
  assert.deepEqual(legacy, await modelTool({ ...args, view:'full' }, env));
  assert.deepEqual(JSON.parse(legacy.content[0].text), legacy.structuredContent);
  assert(!('view' in legacy.structuredContent));
  const icon = legacy.structuredContent.harnesses[0]?.icon;
  assert.ok(icon);
  const uri = 'harness-detection://icons/' + icon.sha256;
  const summary = await modelTool({ ...args, view:'summary' }, env);
  assert.deepEqual(summary.structuredContent.harnesses, [
    { id:'codex', status:'reported', freshness:'cached', count:3, iconUri: uri },
  ]);
  const picker = await modelTool({ ...args, view:'picker' }, env);
  assert.doesNotMatch(JSON.stringify(picker), /effort|variants|base64|binaries/);
  assert.equal(picker.content[0].text,'codex: 3 models (reported, cached)');
  const data = picker.structuredContent;
  assert('view' in data && data.view === 'picker');
  const models = data.harnesses[0]?.models;
  assert.ok(models);
  assert.equal(new Set(models.map(m => m.routeId)).size, 3);
  assert.deepEqual(models.map(m => m.displayName), ['one / alpha','two / alpha','beta']);
  const templates = await handleJsonRpcMessage({ method:'resources/templates/list' }, { env });
  assert.match(JSON.stringify(templates), /icons\u002f\{sha256\}/);
  const read = await handleJsonRpcMessage({ method:'resources/read', params:{ uri } }, { env });
  assert.deepEqual(read?.result, { contents:[{ uri, mimeType:'image/png', blob:icon.base64 }] });
  const bad = await handleJsonRpcMessage({ method:'resources/read', params:{ uri:uri + '/..' } }, { env });
  assert.equal(bad?.error?.code,-32602);
});

test('background auto returns missing or stale rows and shares a scoped probe with blocking auto', async t => {
  const { root, env } = sandbox(t);
  executable(path.join(env.PATH,'codex'),fixture);
  executable(path.join(env.PATH,'gemini'),fixture);
  const args = /** @type {const} */ ({ view:'picker', mode:'auto', harness_ids:ids, background_refresh:true });
  const calls = () => fs.readFileSync(path.join(root,'calls'),'utf8');
  for (const freshness of ['none','stale']) {
    const results = await Promise.all([modelTool(args,env), modelTool(args,env)]);
    assert.deepEqual(results[0],results[1]);
    assert.equal(results[0].structuredContent.harnesses[0]?.freshness,freshness);
    await new Promise(resolve => setImmediate(resolve));
    const snapshot = await listModels({ harnessIds:ids },{ env });
    assert.equal(snapshot.harnesses[0]?.freshness,'live');
    const hit = await modelTool(args,env);
    assert.equal(hit.structuredContent.harnesses[0]?.freshness,'cached');
    if (freshness === 'none') {
      assert.equal(calls(),'codex\n');
      const dir = path.join(env.HARNESS_DETECTION_HOME,'models-v1');
      const file = path.join(dir,fs.readdirSync(dir)[0] ?? '');
      const raw = fs.readFileSync(file,'utf8');
      fs.writeFileSync(file,raw.replace(/"timestamp":\s*\d+/, '"timestamp":1'));
    }
  }
  assert.equal(calls(),'codex\ncodex\n');
});

test('invalid views and contradictory refresh options fail without probing', async t => {
  const { root, env } = sandbox(t);
  executable(path.join(env.PATH,'codex'),fixture);
  const background = { view:'summary', background_refresh:true, mode:'auto' };
  for (const args of [{include_effort:true},{view:'picker',include_effort:'yes'},
    {view:'picker',cached_icon_uris:[]},{icons:'dark',cached_icon_uris:[]},
    ...[null,{},[1],['../icon'],Array(129).fill('x')].map(cached_icon_uris => ({view:'picker',icons:'dark',cached_icon_uris})),
    {view:null}, {view:'unknown'}, {background_refresh:'true'}, background,
    { ...background, harness_ids:['codex','pi'] }, { ...background, harness_ids:ids, view:'full' },
    ...['refresh','cache-only'].map(mode => ({ ...background, harness_ids:ids, mode }))]) {
    const response = await handleJsonRpcMessage({ method:'tools/call',
      params:{ name:'hd_list_models', arguments:args } },{ env });
    assert.ok(response?.result && 'isError' in response.result && response.result.isError);
  }
  await assert.rejects(listModels({ ...{ view:'picker' }, harnessIds:ids },{ env }),/Expected/);
  assert(!fs.existsSync(path.join(root,'calls')));
});

test('a background miss fills the cache without another probing request', async t => {
  const { env } = sandbox(t);
  executable(path.join(env.PATH,'codex'),fixture);
  const args = /** @type {const} */ ({ view:'summary', mode:'auto', harness_ids:ids, background_refresh:true });
  const first = await modelTool(args,env);
  assert.equal(first.structuredContent.harnesses[0]?.freshness,'none');
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve,25));
    const cached = await listModels({ mode:'cache-only', harnessIds:ids },{ env });
    if (cached.harnesses[0]?.freshness === 'cached') {
      assert.equal(cached.harnesses[0].models.length,3);
      return;
    }
  }
  assert.fail('background probe did not populate the cache');
});

test('one picker call supplies provider groups, capabilities, effort and only missing PNGs', async t => {
  const { env, root } = sandbox(t);
  executable(path.join(env.PATH, 'codex'), fixture);
  executable(path.join(env.PATH, 'opencode'), `
    if (process.argv[2] === 'plugin') console.log('No plugins found');
    else console.log(JSON.stringify({data:['openai-codex','anthropic','mlx','omlx','pair','strata','opencode','ollama']
      .map(providerID => ({providerID,enabled:true,modelID:'same',type:'chat',limit:{context:4096},
        capabilities:{tools:false,input:['text','image']},variants:[{id:'high'},{id:'custom'}]}))}));`);
  const args = /** @type {const} */ ({ view:'picker', icons:'dark', mode:'refresh', include_effort:true,
    cached_icon_uris:[], harness_ids:['codex','opencode'] });
  const first = (await modelTool(args,env)).structuredContent;
  assert('view' in first && first.view === 'picker' && first.images);
  const row = first.harnesses.find(h => h.id === 'opencode');
  assert.ok(row);
  assert.equal(row.providers.length,8);
  assert.equal(row.providers[0]?.name,'OpenAI Codex');
  assert.equal(row.providers[0]?.iconUri,first.harnesses.find(h => h.id === 'codex')?.iconUri);
  assert.equal(first.harnesses.find(h => h.id === 'codex')?.providers[2]?.name,'Codex');
  assert.equal(new Set(row.providers.map(p => p.iconUri)).size,8);
  assert.equal(new Set(row.models.map(m => m.routeId)).size,8);
  assert.deepEqual(row.models[0]?.capabilities,{kind:'chat',tools:false,vision:true,contextWindow:4096});
  assert.deepEqual(row.models[0]?.effort?.values,['high']);
  assert.deepEqual(row.models[0]?.variants,['high','custom']);
  const cached_icon_uris = Object.keys(first.images);
  assert.equal(cached_icon_uris.length,9);
  for (const [uri, icon] of Object.entries(first.images)) {
    assert.equal(uri,'harness-detection://icons/'+icon.sha256);
    assert.equal(icon.base64,resourceIcon(uri)?.base64);
  }
  const warm = /** @type {const} */ ({ ...args, mode:'cache-only', cached_icon_uris });
  const next = await modelTool(warm,env);
  const snapshot = next.structuredContent;
  assert('view' in snapshot && snapshot.view === 'picker');
  assert.deepEqual(snapshot.images,{});
  assert.deepEqual(snapshot.harnesses.find(h => h.id === row.id)?.models,row.models);
  assert.doesNotMatch(JSON.stringify(next),/base64/);
  const light = (await modelTool({...warm,icons:'light'},env)).structuredContent;
  assert('view' in light && light.images);
  assert.equal(Object.keys(light.images).length,1);
  const summary = (await modelTool({view:'summary',icons:'dark',harness_ids:ids,cached_icon_uris:[]},env)).structuredContent;
  assert('view' in summary && summary.images && Object.keys(summary.images).length === 1);
  assert.equal(fs.readFileSync(path.join(root,'calls'),'utf8'),'codex\n');
});

test('generation requires a fresh matched chat route and a matching host receipt', async t => {
  const { env } = sandbox(t);
  executable(path.join(env.PATH,'codex'),fixture);
  const data = (await modelTool({view:'picker',mode:'refresh',harness_ids:ids},env)).structuredContent;
  assert('view' in data && data.view === 'picker');
  const harness = data.harnesses[0];
  const model = harness?.models[0];
  assert(harness && model);
  const {routeId} = model;
  for (const outcome of /** @type {const} */ (['generated','denied','inconclusive'])) {
    const result = await verifyGeneration({ harness, routeId, generate: async (id, route) => {
      assert.equal(id,'codex');
      assert.equal(route.provider,'one');
      return { routeId, outcome };
    }});
    assert.equal(result.availability, outcome === 'generated' ? 'verified' : outcome === 'denied' ? 'unavailable' : 'unknown');
  }
  const mismatch = await verifyGeneration({ harness, routeId, generate:async () => ({routeId:'other',outcome:'generated'}) });
  assert.equal(mismatch.availability,'unknown');
  let calls = 0;
  const generate = async () => { calls++; throw new Error('provider failure'); };
  for (const candidate of /** @type {const} */ ([harness,{...harness,models:[]},{...harness,status:'signed-out'},
    {...harness,freshness:'none'},{...harness,freshness:'stale'},
    {...harness,models:[{...model,capabilities:{...model.capabilities,kind:'embedding'}}]}])) {
    assert.deepEqual(await verifyGeneration({harness:candidate,routeId,generate}),{routeId,availability:'unknown'});
  }
  assert.equal(calls,1);
});
