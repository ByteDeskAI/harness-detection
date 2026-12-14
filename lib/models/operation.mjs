// @ts-check
/** @import { Mode, ModelRequest, ModelToolArguments } from './contracts.mjs' */
import { object } from './normalize.mjs';

const id = /^[a-z0-9][a-z0-9-]{0,95}$/;
const limit = 128;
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
  usage: `models [${idsFlag} a,b] [${modeFlag} ${modes.join('|')}]`,
  help: modes.map(mode => '  ' + mode.padEnd(12) + descriptions[mode]),
  inputSchema: {
    type: 'object', additionalProperties: false,
    properties: {
      harness_ids: { type: 'array', minItems: 1, maxItems: limit, items: { type: 'string', pattern: id.source } },
      mode: { type: 'string', enum: modes, default: modes[0] },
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
  if (!object(request) || Object.keys(request).some(k => k !== 'mode' && k !== 'harnessIds')) throw new InvalidModelRequest();
  const { mode = modes[0], harnessIds } = request;
  if (!validMode(mode)) throw new InvalidModelRequest();
  if (harnessIds === undefined) return { mode };
  if (!Array.isArray(harnessIds) || !harnessIds.length || harnessIds.length > limit
    || !harnessIds.every(value => typeof value === 'string' && id.test(value))) throw new InvalidModelRequest();
  return { mode, harnessIds };
}

/** @param {readonly string[]} argv @returns {ModelRequest} */
export function fromCli(argv) {
  let mode;
  /** @type {string[]} */
  const harnessIds = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] ?? '';
    const key = token.split('=', 1)[0];
    const value = token.includes('=') ? token.slice(token.indexOf('=') + 1) : argv[++i];
    if (!value) throw new InvalidModelRequest();
    if (key === idsFlag) harnessIds.push(...value.split(',').map(value => value.trim()));
    else if (key === modeFlag && !mode) mode = value;
    else throw new InvalidModelRequest();
  }
  return validateRequest({ mode, harnessIds: harnessIds.length ? harnessIds : undefined });
}

/** @param {ModelToolArguments} args @returns {ModelRequest} */
export function fromMcp(args) {
  if (!object(args) || Object.keys(args).some(k => !Object.hasOwn(modelOperation.inputSchema.properties, k))) {
    throw new InvalidModelRequest();
  }
  return validateRequest({ mode: args.mode, harnessIds: args.harness_ids });
}
