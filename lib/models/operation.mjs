// @ts-check
/** @import { Mode, ModelRequest, ModelToolArguments } from './contracts.mjs' */
import { object } from './normalize.mjs';
import { iconOption, iconTheme } from './icons.mjs';

const id = /^[a-z0-9][a-z0-9-]{0,95}$/;
const limit = 128;
const iconPattern = /^harness-detection:\/\/icons\/[a-f0-9]{64}$/;
/** @satisfies {readonly Mode[]} */
const modes = /** @type {const} */ (['auto', 'cache-only', 'refresh']);
/** @satisfies {Record<Mode, string>} */
const descriptions = {
  auto: 'Reuse fresh results and probe missing or stale sources.',
  'cache-only': 'Read installation evidence and cached models without starting probes.',
  refresh: 'Probe the selected sources again and update the cache.',
};
const idsFlag = '--harnesses';
const modeFlag = '--mode';

export const modelOperation = /** @type {const} */ ({
  command: 'models',
  tool: 'hd_list_models',
  op: 'list-models',
  usage: `models [${idsFlag} a,b] [${modeFlag} ${modes.join('|')}] ${iconOption.usage}`,
  help: modes.map(mode => '  ' + mode.padEnd(12) + descriptions[mode]),
  inputSchema: {
    type: 'object', additionalProperties: false,
    properties: {
      harness_ids: { type: 'array', minItems: 1, maxItems: limit, items: { type: 'string', pattern: id.source } },
      mode: { type: 'string', enum: modes, default: modes[0] },
      view: { type: 'string', enum: ['summary', 'picker', 'full'], default: 'full',
        description: 'Compact views default to cache-only and return icon URIs. Full defaults to auto and embeds requested icons.' },
      background_refresh: { type: 'boolean', description: 'Compact auto only, with one harness ID. Return cache immediately and refresh stale or missing data.' },
      include_effort: { type: 'boolean', description: 'Include effort, defaults and variants in picker rows.' },
      cached_icon_uris: { type: 'array', maxItems: limit, items: { type: 'string', pattern: iconPattern.source },
        description: 'With compact views and icons, return each missing PNG once. Send [] for a cold cache.' },
      icons: iconOption.schema,
    },
  },
});

export class InvalidModelRequest extends Error {
  constructor() { super('Expected ' + modelOperation.usage); }
}

/** @param {unknown} value @returns {value is Mode} */
function validMode(value) {
  return modes.some(mode => value === mode);
}

/** @typedef {ModelRequest & {mode: Mode}} ValidatedRequest */
/** @param {unknown} request @returns {ValidatedRequest} */
export function validateRequest(request) {
  if (!object(request) || Object.keys(request).some(k => k !== 'mode' && k !== 'harnessIds' && k !== 'icons')) throw new InvalidModelRequest();
  const { mode = modes[0], harnessIds } = request;
  if (!validMode(mode)) throw new InvalidModelRequest();
  let icons;
  try { icons = iconTheme(request.icons); } catch { throw new InvalidModelRequest(); }
  const options = icons ? { mode, icons } : { mode };
  if (harnessIds === undefined) return options;
  if (!Array.isArray(harnessIds) || !harnessIds.length || harnessIds.length > limit
    || !harnessIds.every(value => typeof value === 'string' && id.test(value))) throw new InvalidModelRequest();
  return { ...options, harnessIds };
}

/** @param {readonly string[]} argv @returns {ModelRequest} */
export function fromCli(argv) {
  let mode;
  let icons;
  /** @type {string[]} */
  const harnessIds = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] ?? '';
    const key = token.split('=', 1)[0];
    const value = token.includes('=') ? token.slice(token.indexOf('=') + 1) : argv[++i];
    if (!value) throw new InvalidModelRequest();
    if (key === idsFlag) harnessIds.push(...value.split(',').map(value => value.trim()));
    else if (key === modeFlag && !mode) mode = value;
    else if (key === iconOption.flag && !icons) icons = value;
    else throw new InvalidModelRequest();
  }
  return validateRequest({ mode, icons, harnessIds: harnessIds.length ? harnessIds : undefined });
}

/** @param {ModelToolArguments} args @returns {ModelRequest} */
export function fromMcp(args) {
  if (!object(args) || Object.keys(args).some(k => !Object.hasOwn(modelOperation.inputSchema.properties, k))) {
    throw new InvalidModelRequest();
  }
  const { view = 'full', background_refresh: background = false } = args;
  if ((view !== 'summary' && view !== 'picker' && view !== 'full') || typeof background !== 'boolean') {
    throw new InvalidModelRequest();
  }
  const { include_effort, cached_icon_uris } = args;
  if (include_effort !== undefined && (view !== 'picker' || typeof include_effort !== 'boolean')) {
    throw new InvalidModelRequest();
  }
  if (cached_icon_uris !== undefined && (view === 'full' || !args.icons || !Array.isArray(cached_icon_uris)
      || cached_icon_uris.length > limit || !cached_icon_uris.every(uri => typeof uri === 'string' && iconPattern.test(uri)))) {
    throw new InvalidModelRequest();
  }
  const mode = args.mode === undefined && view !== 'full' ? 'cache-only' : args.mode;
  const request = validateRequest({ mode, harnessIds: args.harness_ids, icons: args.icons });
  if (background && (view === 'full' || mode !== 'auto' || request.harnessIds?.length !== 1)) {
    throw new InvalidModelRequest();
  }
  return request;
}
