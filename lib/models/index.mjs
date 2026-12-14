// @ts-check
/** @import { Definition, DiscoveryOptions, HarnessModels, Mode, ModelRequest, ModelSnapshot } from './contracts.mjs' */
import { loadMergedCatalog } from '../catalog.mjs';
import { installation } from './installation.mjs';
import { iconFields } from './icons.mjs';
import { inventory } from './cache.mjs';
import { adapters } from './adapters.mjs';
import { InvalidModelRequest, validateRequest } from './operation.mjs';
export { InvalidModelRequest };

/** @type {readonly Definition[]} */
const supplemental = [
  { id: 'pi', catalogSource: 'native', binaries: [{ name: 'pi' }], apps: {}, globalPaths: { configDir: '~/.pi' } },
  { id: 'ollama', catalogSource: 'native', binaries: [{ name: 'ollama' }],
    apps: { darwin: ['/Applications/Ollama.app'] }, globalPaths: { configDir: '~/.ollama' } },
  { id: 'lmstudio', catalogSource: 'native', binaries: [{ name: 'lms' }],
    apps: { darwin: ['/Applications/LM Studio.app'] }, globalPaths: { configDir: '~/.lmstudio' } },
];

/** @param {Definition} desc @param {NodeJS.ProcessEnv} env @param {Mode} mode @param {boolean} explicit @returns {Promise<HarnessModels | null>} */
async function inspect(desc, env, mode, explicit) {
  const { id, catalogSource } = desc;
  const { app, configured, binaries } = installation(desc, env);
  const presence = binaries.length ? 'cli' : app ? 'app' : configured ? 'config-only' : 'absent';
  if (presence === 'absent' && !explicit) return null;
  const local = id === 'ollama' || id === 'lmstudio';
  const adapter = adapters.get(id);
  const binary = binaries.find(b => b.name === adapter?.binary);
  const enabled = binary || (id === 'ollama' && app);
  const result = adapter && enabled ? await inventory(adapter, binary, env, mode) : null;
  return {
    id, catalogSource, kind: local ? 'local' : 'harness', installation: presence, app, configured,
    binaries: binaries.map(b => b.name),
    ...result ?? {
      status: adapter ? 'unavailable' : 'unsupported', reason: adapter ? 'no-cli' : 'no-adapter',
      scope: null, source: null, observedAt: null, expiresAt: null, freshness: 'none', models: [],
    },
  };
}

/**
 * On-demand Node API. Re-read static catalog contributions and presence even on cache hits.
 * @param {ModelRequest} [request] @param {DiscoveryOptions} [options] @returns {Promise<ModelSnapshot>}
 */
export async function listModels(request = {}, { env = process.env } = {}) {
  const { harnessIds, mode, icons } = validateRequest(request);
  /** @type {Map<string, Definition>} */
  const definitions = loadMergedCatalog({ env }).byId;
  for (const desc of supplemental) if (!definitions.has(desc.id)) definitions.set(desc.id, desc);
  if (harnessIds?.some(id => !definitions.has(id))) throw new InvalidModelRequest();
  const selected = [...definitions.values()].filter(d => !harnessIds || harnessIds.includes(d.id));
  const results = await Promise.all(selected.map(d => inspect(d, env, mode, Boolean(harnessIds))));
  const rows = results.filter(row => row !== null);
  const harnesses = icons ? rows.map(row => ({ ...row, ...iconFields(row.id, icons) })) : rows;
  return { ok: true, schemaVersion: 1, harnesses };
}

/** Only an explicit host operation can confirm access. Never run from discovery.
 * @param {import('./contracts.mjs').GenerationCheck} check
 * @returns {Promise<import('./contracts.mjs').GenerationResult>} */
export async function verifyGeneration({ harness, routeId, generate }) {
  const route = harness.models.find(model => model.routeId === routeId);
  if (!route || harness.status !== 'reported' || harness.freshness === 'stale'
      || harness.freshness === 'none' || route.capabilities.kind !== 'chat') {
    return { routeId, availability: 'unknown' };
  }
  try {
    const receipt = await generate(harness.id, route);
    if (receipt.routeId === routeId) {
      if (receipt.outcome === 'generated') return { routeId, availability: 'verified' };
      if (receipt.outcome === 'denied') return { routeId, availability: 'unavailable' };
    }
  } catch { /* Transient failures are inconclusive. Do not expose provider diagnostics. */ }
  return { routeId, availability: 'unknown' };
}
