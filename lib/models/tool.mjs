// @ts-check
/** @import { HarnessModels, ModelSummary, ModelToolArguments, ModelToolResult, ModelToolSnapshot, PickerRow, PickerProvider, IconTheme, HarnessIcon } from './contracts.mjs' */
import { listModels } from './index.mjs';
import { iconUri, iconFields, resourceIcon } from './icons.mjs';
import { fromMcp } from './operation.mjs';

/** @param {HarnessModels} row @returns {ModelSummary} */
function summary({ id, status, freshness, models, icon }) {
  return { id, status, freshness, count: models.length, ...(icon && { iconUri: iconUri(icon) }) };
}

const names = new Map([
  ['claude', 'Claude'], ['codex', 'Codex'], ['gemini-cli', 'Gemini CLI'], ['kiro', 'Kiro'],
  ['anthropic', 'Anthropic'], ['openai-codex', 'OpenAI Codex'], ['openai', 'OpenAI'],
  ['opencode', 'OpenCode'], ['ollama', 'Ollama'], ['lmstudio', 'LM Studio'],
  ['mlx', 'MLX'], ['omlx', 'oMLX'], ['pair', 'Pair'], ['strata', 'Strata'],
]);
const artwork = new Map([['anthropic', 'claude'], ['openai-codex', 'codex'], ['openai', 'codex']]);

/** @param {string} harness @param {string | null} id @param {IconTheme | undefined} theme @returns {PickerProvider} */
function providerInfo(harness, id, theme) {
  const key = id ?? harness;
  const { icon } = iconFields(artwork.get(key) ?? key, theme);
  return { id, name: names.get(key) ?? key, ...(icon && { iconUri: iconUri(icon) }) };
}

/** @param {HarnessModels} row @param {ModelToolArguments} args @returns {PickerRow} */
function picker(row, args) {
  const ids = new Set(row.models.map(m => m.provider));
  return {
    ...summary(row),
    providers: Array.from(ids, id => providerInfo(row.id, id, args.icons)),
    models: row.models.map(({ id, provider, type, capabilities, resolvedId, effort, variants }) => ({
      routeId: [row.id, provider, id, type].join('|'),
      id, provider, type, capabilities, resolvedId, displayName: provider ? provider + ' / ' + id : id,
      ...(args.include_effort && { effort, variants }),
    })),
  };
}

/** @param {readonly (ModelSummary | PickerRow)[]} rows @param {readonly string[] | undefined} cached
 * @returns {{images?: Readonly<Record<string, HarnessIcon>>}} */
function imageDelta(rows, cached) {
  if (!cached) return {};
  const known = new Set(cached);
  /** @type {Map<string, HarnessIcon>} */
  const images = new Map();
  for (const row of rows) {
    for (const { iconUri: uri } of [row, ...('providers' in row ? row.providers : [])]) {
      if (!uri || known.has(uri)) continue;
      known.add(uri);
      const image = resourceIcon(uri);
      if (image) images.set(uri, image);
    }
  }
  return { images: Object.fromEntries(images) };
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
  if (view === 'summary') {
    const rows = harnesses.map(summary);
    return { ok: true, schemaVersion: 1, view, harnesses: rows, ...imageDelta(rows, args.cached_icon_uris) };
  }
  const rows = harnesses.map(row => picker(row, args));
  return { ok: true, schemaVersion: 1, view, harnesses: rows, ...imageDelta(rows, args.cached_icon_uris) };
}

/** @param {ModelToolArguments} args @param {NodeJS.ProcessEnv} env @returns {Promise<ModelToolResult>} */
export async function modelTool(args, env) {
  const snapshot = await discover(args, env);
  const text = 'view' in snapshot
    ? snapshot.harnesses.map(row => row.id + ': ' + row.count + ' models (' + row.status + ', ' + row.freshness + ')').join('\n') || 'No harnesses detected.'
    : JSON.stringify(snapshot, null, 2);
  return { content: [{ type: 'text', text }], structuredContent: snapshot, isError: false };
}
