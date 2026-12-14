// @ts-check
/** @import { HarnessModels, ModelSummary, ModelToolArguments, ModelToolResult, ModelToolSnapshot, PickerRow } from './contracts.mjs' */
import { listModels } from './index.mjs';
import { iconUri } from './icons.mjs';
import { fromMcp } from './operation.mjs';

/** @param {HarnessModels} row @returns {ModelSummary} */
function summary({ id, status, freshness, models, icon }) {
  return { id, status, freshness, count: models.length, ...(icon && { iconUri: iconUri(icon) }) };
}

/** @param {HarnessModels} row @returns {PickerRow} */
function picker(row) {
  return {
    ...summary(row),
    models: row.models.map(({ id, provider, type }) => ({
      routeId: [row.id, provider, id, type].join('|'),
      id, provider, type, displayName: provider ? provider + ' / ' + id : id,
    })),
  };
}

/** @param {ModelToolArguments} args @param {NodeJS.ProcessEnv} env @returns {Promise<ModelToolSnapshot>} */
async function discover(args, env) {
  const request = fromMcp(args);
  const { view = 'full', background_refresh: background } = args;
  if (view === 'full') return listModels(request, { env });
  const { harnesses } = await listModels(background ? { ...request, mode: 'cache-only' } : request, { env });
  if (background && harnesses.some(row => row.freshness === 'stale' || row.reason === 'cache-miss')) {
    // Let stdio flush before starting work. Auto rechecks freshness and joins in-flight probes.
    setImmediate(() => { void listModels(request, { env }).catch(() => {}); });
  }
  return view === 'summary'
    ? { ok: true, schemaVersion: 1, view, harnesses: harnesses.map(summary) }
    : { ok: true, schemaVersion: 1, view, harnesses: harnesses.map(picker) };
}

/** @param {ModelToolArguments} args @param {NodeJS.ProcessEnv} env @returns {Promise<ModelToolResult>} */
export async function modelTool(args, env) {
  const snapshot = await discover(args, env);
  const text = 'view' in snapshot
    ? snapshot.harnesses.map(row => row.id + ': ' + row.count + ' models (' + row.status + ', ' + row.freshness + ')').join('\n') || 'No harnesses detected.'
    : JSON.stringify(snapshot, null, 2);
  return { content: [{ type: 'text', text }], structuredContent: snapshot, isError: false };
}
