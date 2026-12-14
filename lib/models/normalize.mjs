// @ts-check
export { object } from './capabilities.mjs';
import { capabilities, object } from './capabilities.mjs';
/** @import { Effort, Model, Source, Outcome, Inventory } from './contracts.mjs' */

/** @param {unknown} value @returns {readonly unknown[]} */
function array(value) {
  if (!Array.isArray(value)) throw new Error('Expected array');
  return value;
}

// Only opaque model identifiers may cross this boundary. Never copy messages, URLs,
// settings, headers, paths, environment, descriptions or provider options.
/** @param {unknown} value @returns {value is string} */
export function identifier(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_.:+/[\]-]{0,191}$/i.test(value)
    && !/(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|eyJ[A-Za-z0-9_-]+\.)|\/\/|\.\./i.test(value);
}

/** @param {unknown} value @returns {string[]} */
function labels(value) {
  return [...new Set(array(value).filter(identifier))];
}

/** @param {Effort['source']} source @param {unknown} [list] @param {unknown} [defaultValue] @param {unknown} [support] @returns {Effort} */
function effort(source, list = [], defaultValue = null, support = null) {
  const values = support === false ? [] : labels(list);
  return {
    status: support === false ? 'unsupported' : values.length ? 'reported' : 'unreported',
    values,
    default: identifier(defaultValue) && values.includes(defaultValue) ? defaultValue : null,
    source,
  };
}

/** @param {string} text @returns {unknown} */
export function json(text) {
  return JSON.parse(text);
}

/** @param {string} text @param {string} type @returns {{ [key: string]: unknown }} */
function response(text, type) {
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = json(line);
    if (object(row) && row.type === type) {
      const result = row.response;
      if (type === 'control_response' && object(result) && result.request_id === 'hd'
          && result.subtype === 'success' && object(result.response)) return result.response;
      if (type === 'response' && row.id === 'hd' && row.command === 'get_available_models'
          && row.success === true && object(row.data)) return row.data;
    }
  }
  throw new Error('Missing reply');
}

/** @param {string} text @returns {readonly unknown[]} */
export function piRows(text) {
  return array(response(text, 'response').models);
}

/** @param {unknown} row @returns {string[]} */
function variants(row) {
  return labels(array(row).map(v => object(v) ? v.id : null));
}

const effortVariants = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

/** @param {Source} source @param {string} text @param {readonly unknown[]} levels @returns {Model[]} */
function parse(source, text, levels) {
  /** @param {unknown} id @param {unknown} [provider] @param {Partial<Model>} [fields] @param {unknown} [raw] @returns {Model} */
  function model(id, provider = null, fields = {}, raw = null) {
    if (!identifier(id) || (provider !== null && !identifier(provider))) throw new Error('Invalid identifier');
    return { id, type: null, provider, resolvedId: null, variants: [], effort: effort(null),
      capabilities: capabilities(source, raw), ...fields };
  }
  if (source === 'opencode.models' || source === 'pi.list-models') {
    const lines = text.trim().split(/\r?\n/);
    if (source === 'opencode.models') {
      return lines.map(line => {
        const split = line.indexOf('/');
        if (split < 1) throw new Error('Invalid route');
        return model(line.slice(split + 1), line.slice(0, split));
      });
    }
    if (!/^provider\s+model\s+/i.test(lines.shift() ?? '')) throw new Error('Missing header');
    return lines.map(line => {
      const [provider, id] = line.trim().split(/\s+/);
      return model(id, provider);
    });
  }

  const data = source === 'claude.initialize' ? response(text, 'control_response')
    : source === 'pi.get_available_models' ? piRows(text) : json(text);
  const rows = array(object(data) ? (source === 'opencode.model.list' ? data.data : data.models) : data);
  if (rows.length > 4096) throw new Error('Too many models');
  const result = [];
  for (const [index, row] of rows.entries()) {
    if (typeof row === 'string' && (source === 'kiro.list-models' || source === 'gemini.list-models')) {
      result.push(model(row));
      continue;
    }
    if (!object(row)) throw new Error('Invalid row');
    const type = identifier(row.type) ? row.type : null;
    switch (source) {
      case 'codex.debug.models': {
        if (typeof row.visibility !== 'string') throw new Error('Missing visibility');
        if (row.visibility !== 'list') continue;
        const values = array(row.supported_reasoning_levels ?? []).map(v => object(v) ? v.effort : null);
        result.push(model(row.slug, row.provider, {
          effort: effort('reasoning-levels', values, row.default_reasoning_level),
        }, row));
        break;
      }
      case 'claude.initialize':
        result.push(model(row.value, row.provider, {
          resolvedId: identifier(row.resolvedModel) ? row.resolvedModel : null,
          effort: effort('effort-levels', row.supportedEffortLevels, row.defaultEffortLevel, row.supportsEffort),
        }, row));
        break;
      case 'opencode.model.list': {
        if (typeof row.enabled !== 'boolean') throw new Error('Missing enabled flag');
        if (!row.enabled) continue;
        if (!identifier(row.providerID)) throw new Error('Missing provider');
        const ids = variants(row.variants ?? []);
        result.push(model(row.modelID, row.providerID, {
          type, variants: ids,
          effort: effort('variants', ids.filter(id => effortVariants.has(id))),
        }, row));
        break;
      }
      case 'pi.get_available_models': {
        if (!identifier(row.provider)) throw new Error('Missing provider');
        const values = levels[index];
        result.push(model(row.id, row.provider, {
          type,
          effort: Array.isArray(values) ? effort('pi-ai', values) : effort(null, [], null, row.reasoning),
        }, row));
        break;
      }
      case 'gemini.list-models':
      case 'kiro.list-models':
        result.push(model(row.modelId ?? row.id ?? row.name, row.provider, {}, row));
        break;
      case 'ollama.tags':
        result.push(model(row.model ?? row.name, 'ollama', {}, row));
        break;
      case 'lms.ls':
        result.push(model(row.modelKey, 'lmstudio', { type }, row));
        break;
    }
  }
  return result;
}

/** @param {Source} source @param {Outcome<string>} outcome @param {readonly unknown[]} [levels] @returns {Inventory} */
export function normalize(source, outcome, levels = []) {
  const scope = source === 'lms.ls' || source === 'ollama.tags' ? 'local' : 'user';
  if (!outcome.ok) {
    return outcome.reason === 'signed-out'
      ? { scope, source, status: 'signed-out', reason: null, models: [] }
      : { scope, source, status: 'unavailable', reason: outcome.reason, models: [] };
  }
  try {
    const models = parse(source, outcome.value, levels);
    const unique = new Map(models.map(m => [JSON.stringify([m.provider, m.id]), m]));
    return { scope, source, status: unique.size ? 'reported' : 'unreported', reason: null, models: [...unique.values()] };
  } catch {
    return { scope, source, status: 'unavailable', reason: 'invalid-response', models: [] };
  }
}
