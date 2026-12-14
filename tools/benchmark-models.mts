// Run from the target checkout with Node 24. Only fixture executables are on PATH.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

type View = 'summary' | 'picker' | undefined;
interface Request {
  harness_ids: string[];
  mode: 'refresh' | 'cache-only' | 'auto';
  view: View;
  background_refresh: true | undefined;
}
interface Sample { ms: number; bytes: number }
function object(x: unknown): x is { [key: string]: unknown } {
  return typeof x === 'object' && x !== null;
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-bench-'));
const state = path.join(root, 'state');
const env = { HOME: root, PATH: root, HARNESS_DETECTION_HOME: state,
  HARNESS_SPI_HOME: path.join(root, 'spi'), HARNESS_DETECTION_NO_AUTOSTART: '1' };
const all = ['codex', 'gemini-cli'];
const selected = ['codex'];
const legacy = process.argv.includes('--legacy');
function request(view?: View, ids = all, slow = false): Request {
  return { harness_ids: ids, mode: slow ? 'auto' : 'cache-only', view,
    background_refresh: slow && view ? true : undefined };
}
function render(data: unknown, args: Request): string {
  assert(object(data) && Array.isArray(data.harnesses));
  const rows: unknown[] = data.harnesses;
  assert.equal(rows.length, args.harness_ids.length);
  return rows.map(row => {
    assert(object(row) && typeof row.id === 'string' && args.harness_ids.includes(row.id));
    assert.equal(row.status, 'reported');
    if (args.mode === 'auto') assert.equal(row.freshness, args.view ? 'stale' : 'live');
    if (args.view === 'summary') {
      assert.equal(row.count, 40);
      return row.id + ' (40)';
    }
    assert(Array.isArray(row.models));
    const models: unknown[] = row.models;
    assert.equal(models.length, 40);
    return models.map(model => {
      assert(object(model) && typeof model.id === 'string');
      return '<option>' + row.id + ' / ' + model.id + '</option>';
    }).join('');
  }).join('\n');
}
async function session(work: (call: (args: Request) => Promise<Sample>) => Promise<void>): Promise<void> {
  const child = spawn(process.execPath, [path.resolve('scripts/harness-detection.mjs'), 'mcp'],
    { cwd: root, env, stdio: ['pipe', 'pipe', 'inherit'] });
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function rpc<T>(method: string, params: T): Promise<[unknown, number]> {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
    const line: unknown = (await lines.next()).value;
    assert(typeof line === 'string');
    const message: unknown = JSON.parse(line);
    assert(object(message) && message.id === id && object(message.result) && !message.result.isError);
    return [message.result.structuredContent, Buffer.byteLength(line) + 1];
  }
  try {
    await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'bench', version: '1' } });
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    await work(async args => {
      const start = performance.now();
      const [data, bytes] = await rpc('tools/call', { name: 'hd_list_models', arguments: args });
      assert(render(data, args).length);
      return { ms: performance.now() - start, bytes };
    });
  } finally {
    child.stdin.end();
    await closed;
  }
}
function report(label: string, samples: Sample[]): void {
  samples.sort((a,b) => a.ms - b.ms);
  const percentile = (p: number) => samples[Math.ceil(samples.length * p) - 1]?.ms.toFixed(3);
  console.log(label, samples.length, percentile(.5), percentile(.95), Math.max(...samples.map(s => s.bytes)));
}
try {
  for (const name of ['codex','gemini']) {
    const models = Array.from({length:40}, (_,i) => name === 'codex'
      ? { slug: 'fixture-' + i, visibility:'list', supported_reasoning_levels:[{effort:'low'},{effort:'high'}] }
      : { modelId:'fixture-' + i });
    fs.writeFileSync(path.join(root,name), '#!' + process.execPath + '\nsetTimeout(()=>console.log(' +
      JSON.stringify(JSON.stringify({ models })) + '),150);', {mode:0o700});
  }
  await session(async call => { await call({ ...request(), mode:'refresh' }); });
  console.log('case n p50_ms p95_ms max_response_bytes');
  const views: View[] = legacy ? [undefined] : [undefined,'summary','picker'];
  for (const view of views) {
    const samples: Sample[] = [];
    for (let i=0; i<20; i++) {
      const start = performance.now();
      await session(async call => {
        const { bytes } = await call(request(view));
        samples.push({ ms:performance.now()-start, bytes });
      });
    }
    report('cold-' + (view ?? 'default'), samples);
    await session(async call => {
      for (const ids of [all,selected]) {
        const warm: Sample[] = [];
        for (let i=0; i<100; i++) warm.push(await call(request(view,ids)));
        report('warm-' + (view ?? 'default') + '-' + ids.length, warm);
      }
    });
  }
  await session(async call => {
    const slow: Sample[] = [];
    const fresh: Sample[] = [];
    const dir = path.join(state,'models-v1');
    for (let i=0; i<20; i++) {
      for (const name of fs.readdirSync(dir)) {
        const file = path.join(dir,name);
        const entry: unknown = JSON.parse(fs.readFileSync(file,'utf8'));
        assert(object(entry));
        entry.timestamp = Date.now()-301000;
        fs.writeFileSync(file,JSON.stringify(entry));
      }
      const start = performance.now();
      slow.push(await call(request(legacy ? undefined : 'picker',selected,true)));
      if (!legacy) await call(request(undefined,selected,true));
      fresh.push({ ms: performance.now()-start, bytes: 0 });
    }
    report('stale-first',slow);
    report('stale-through-live',fresh);
  });
} finally {
  fs.rmSync(root,{recursive:true,force:true});
}
