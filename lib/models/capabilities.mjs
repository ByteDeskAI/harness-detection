// @ts-check
/** @import { ModelCapabilities, Source } from './contracts.mjs' */
/** @param {unknown} value @returns {value is { [key: string]: unknown }} */
export function object(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {unknown} value @returns {number | null} */
function tokens(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** @param {unknown} value @returns {boolean | null} */
function flag(value) {
  return typeof value === 'boolean' ? value : null;
}

/** @param {unknown} value @returns {value is ModelCapabilities} */
export function validCapabilities(value) {
  return object(value) && Object.keys(value).length === 4
    && (value.kind === 'chat' || value.kind === 'embedding' || value.kind === 'decision' || value.kind === 'unknown')
    && tokens(value.contextWindow) === value.contextWindow
    && flag(value.vision) === value.vision && flag(value.tools) === value.tools;
}

/** Keep adapter metadata separate from the raw type used in existing route IDs.
 * @param {Source} source @param {unknown} raw @returns {ModelCapabilities} */
export function capabilities(source, raw) {
  const row = object(raw) ? raw : {};
  const caps = object(row.capabilities) ? row.capabilities : {};
  const limit = object(row.limit) ? row.limit : {};
  const input = row.input_modalities ?? caps.input ?? row.input;
  const modalities = Array.isArray(input) && input.length && input.every(v => typeof v === 'string')
    ? input : null;
  const type = typeof row.type === 'string' ? row.type.toLowerCase() : null;
  const chatSource = source === 'codex.debug.models' || source === 'claude.initialize'
    || source === 'kiro.list-models' || source === 'gemini.list-models';
  const piChat = source === 'pi.get_available_models' && modalities?.includes('text')
    && (row.api === 'anthropic-messages' || row.api === 'openai-completions' || row.api === 'openai-responses');
  const textTools = source === 'opencode.model.list' && caps.tools === true
    && Array.isArray(caps.output) && caps.output.includes('text');
  const kind = type === 'decision' ? 'decision' : type === 'embedding' || type === 'embeddings' ? 'embedding'
    : type === 'chat' || type === 'llm' || (!type && (chatSource || textTools || piChat)) ? 'chat' : 'unknown';
  return {
    kind,
    contextWindow: tokens(row.context_window ?? row.contextWindow ?? limit.context ?? row.maxContextLength ?? row.inputTokenLimit),
    vision: flag(row.supportsVision ?? row.vision ?? caps.vision ?? caps.imageInput)
      ?? (modalities ? modalities.includes('image') : null),
    tools: flag(row.supportsTools ?? row.trainedForToolUse ?? caps.tools ?? caps.toolcall),
  };
}

/** @param {unknown} data @returns {ModelCapabilities | null} */
export function localCapabilities(data) {
  if (!object(data) || !Array.isArray(data.capabilities) || !data.capabilities.length
      || !data.capabilities.every(item => typeof item === 'string')) return null;
  const flags = new Set(data.capabilities);
  const info = object(data.model_info) ? data.model_info : {};
  const architecture = info['general.architecture'];
  return {
    kind: flags.has('completion') ? 'chat' : flags.has('embedding') ? 'embedding'
      : flags.has('decision') ? 'decision' : 'unknown',
    contextWindow: typeof architecture === 'string' ? tokens(info[architecture + '.context_length']) : null,
    vision: flags.has('vision'), tools: flags.has('tools'),
  };
}
