// @ts-check
/** @import { Adapter, Binary, Inventory, Mode, Model, HarnessModels } from './contracts.mjs' */
/** @typedef {Pick<HarnessModels, 'observedAt' | 'expiresAt' | 'freshness'> & Inventory} Snapshot */
/** @typedef {{schemaVersion: 1, timestamp: number, result: Inventory}} CacheEntry */
import { validCapabilities } from './capabilities.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { resolveDetectionHome, sha256Text, writeJsonAtomic } from '../paths.mjs';
import { identifier, json, object } from './normalize.mjs';
import { probe, probeEnvironment } from './adapters.mjs';

/** @type {Map<string, Promise<Snapshot>>} */
const inflight = new Map();

/** @param {unknown} value @returns {value is string[]} */
function identifiers(value) {
  return Array.isArray(value) && value.every(identifier);
}

/** @param {unknown} row @returns {row is Model} */
function validModel(row) {
  if (!object(row) || Object.keys(row).length !== 7 || !validCapabilities(row.capabilities) || !identifier(row.id)
    || !(row.type === null || identifier(row.type))
    || !(row.provider === null || identifier(row.provider))
    || !(row.resolvedId === null || identifier(row.resolvedId)) || !identifiers(row.variants)) return false;
  const e = row.effort;
  return object(e) && Object.keys(e).length === 4 && identifiers(e.values)
    && (e.values.length ? e.status === 'reported' : e.status === 'unsupported' || e.status === 'unreported')
    && (e.default === null || (identifier(e.default) && e.values.includes(e.default)))
    && (e.source === null || e.source === 'reasoning-levels' || e.source === 'effort-levels'
      || e.source === 'variants' || e.source === 'pi-ai');
}

/** @param {unknown} entry @param {Adapter} adapter @returns {entry is CacheEntry} */
function valid(entry, adapter) {
  if (!object(entry) || entry.schemaVersion !== 1 || typeof entry.timestamp !== 'number'
    || entry.timestamp <= 0 || entry.timestamp > Date.now()) return false;
  const r = entry.result;
  return object(r) && Object.keys(r).length === 5 && typeof r.source === 'string'
    && (r.scope === 'user' || r.scope === 'isolated' || r.scope === 'local')
    && (r.source === adapter.source || r.source === adapter.fallback?.source)
    && Array.isArray(r.models) && r.models.every(validModel)
    && (r.models.length ? r.status === 'reported' : r.status === 'signed-out'
      || r.status === 'unreported' || r.status === 'unavailable')
    && (r.reason === null || r.reason === 'failed' || r.reason === 'offline'
      || r.reason === 'timeout' || r.reason === 'output-limit' || r.reason === 'invalid-response');
}

/** @param {CacheEntry} entry @param {boolean} live @returns {Snapshot} */
function snapshot({ result, timestamp }, live) {
  const expiry = timestamp + (result.status === 'reported' ? 300_000 : 30_000);
  return {
    ...result, observedAt: new Date(timestamp).toISOString(), expiresAt: new Date(expiry).toISOString(),
    freshness: live ? 'live' : Date.now() >= expiry ? 'stale' : 'cached',
  };
}

/** @param {string} file @param {Adapter} adapter @returns {Snapshot | null} */
function read(file, adapter) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return null;
    const entry = json(fs.readFileSync(file, 'utf8'));
    if (valid(entry, adapter)) return snapshot(entry, false);
  } catch { /* a missing or corrupt cache is a miss */ }
  return null;
}

/** @param {Adapter} adapter @param {Binary | undefined} binary @param {NodeJS.ProcessEnv} env @param {Mode} mode @returns {Promise<Snapshot>} */
export async function inventory(adapter, binary, env, mode) {
  const childEnv = probeEnvironment(env);
  // Different launchers commonly prepend their own bin directories and use
  // different temp roots. The resolved binary and profile determine identity.
  const { PATH, Path, TMPDIR, TMP, TEMP, ...profile } = childEnv;
  const key = sha256Text(JSON.stringify(['capabilities-v1', adapter.source, binary, profile]));
  const file = path.join(resolveDetectionHome(env), 'models-v1', key + '.json');
  if (mode !== 'refresh') {
    const cached = read(file, adapter);
    if (cached && (cached.freshness === 'cached' || mode === 'cache-only')) return cached;
    if (mode === 'cache-only') return {
      scope: null, source: null, status: 'unreported', reason: 'cache-miss', models: [],
      observedAt: null, expiresAt: null, freshness: 'none',
    };
  }
  const pending = inflight.get(file);
  if (pending) return pending;
  const task = probe(adapter, binary, childEnv).then(result => {
    /** @type {CacheEntry} */
    const entry = { schemaVersion: 1, timestamp: Date.now(), result };
    try { writeJsonAtomic(file, entry); } catch { /* optional cache on read-only systems */ }
    return snapshot(entry, true);
  }).finally(() => inflight.delete(file));
  inflight.set(file, task);
  return task;
}
