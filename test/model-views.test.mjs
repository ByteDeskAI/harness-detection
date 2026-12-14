// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { handleJsonRpcMessage } from '../lib/mcp.mjs';
import { modelTool } from '../lib/models/tool.mjs';
import { listModels } from '../lib/models/index.mjs';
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
  for (const args of [{view:null}, {view:'unknown'}, {background_refresh:'true'}, background,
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
