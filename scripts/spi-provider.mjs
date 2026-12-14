#!/usr/bin/env node
// Harness SPI v0.2 exec wire handler for harness-detection implementing harness-discovery@1.
import fs from 'node:fs';
import { iconIndex, iconTheme, InvalidIconTheme, withIcons } from '../lib/models/icons.mjs';
import { modelOperation } from '../lib/models/operation.mjs';
import { InvalidModelRequest, listModels } from '../lib/models/index.mjs';
import { discoverUnknownHarnesses } from '../lib/discover.mjs';
import { readJsonSafe, registryPath } from '../lib/paths.mjs';
import { getHarnessDetail, scanSystem, scanWorkspace } from '../lib/scanner.mjs';
import { HARNESS_DISCOVERY_CONTRACT_VERSION, SPI_VERSION } from '../lib/spi.mjs';

const PROVIDER_ID = 'harness-detection';

function writeResp(payload) {
  process.stdout.write(
    `${JSON.stringify({ spi: SPI_VERSION, provider: PROVIDER_ID, contractVersion: HARNESS_DISCOVERY_CONTRACT_VERSION, ...payload })}\n`,
  );
}

function loadOrScanRegistry(env) {
  const existing = readJsonSafe(registryPath(env), null);
  if (existing && existing.harnesses) return existing;
  const scanned = scanSystem({ env, skipVersionExec: true, emitEvents: false, includeUnknown: false });
  return scanned.registry;
}

async function main() {
  const raw = fs.readFileSync(0, 'utf8').trim();
  let req;
  try {
    req = JSON.parse(raw || '{}');
    if (!req || typeof req !== 'object' || Array.isArray(req)) throw new TypeError();
  } catch {
    writeResp({ id: 'req', ok: false, error: { code: 'INVALID_REQUEST', message: 'Expected a JSON object.', retryable: false } });
    return;
  }

  const reqId = req.id || 'req';
  const op = req.op || '';
  const params = req.params || {};
  const env = process.env;

  try {
    if (op === 'spi.ping') {
      writeResp({ id: reqId, ok: true, result: { pong: true } });
      return;
    }

    if (op === modelOperation.op) {
      const result = await listModels(req.params, { env });
      writeResp({ id: reqId, ok: true, result });
      return;
    }

    if (op === 'detect') {
      const theme = iconTheme(params.icons);
      const reg = loadOrScanRegistry(env);
      const detected = new Set(Array.isArray(reg.detectedIds) ? reg.detectedIds : []);
      const harnesses = { ...(reg.harnesses || {}) };
      if (params.scope === 'project' && params.repoRoot) {
        const ws = scanWorkspace(params.repoRoot, { env, emitEvents: false });
        if (ws.ok && ws.workspace) {
          for (const id of ws.workspace.detectedIds || []) detected.add(id);
          for (const [k, v] of Object.entries(ws.workspace.harnesses || {})) {
            harnesses[k] = {
              configDir: null,
              version: null,
              detected: true,
              ...(harnesses[k] || {}),
              ...v,
            };
          }
        }
      }
      writeResp({
        id: reqId,
        ok: true,
        result: { detectedIds: [...detected].sort(), harnesses: withIcons(harnesses, theme), updatedAt: reg.updatedAt || null },
      });
      return;
    }

    if (op === 'resolve-homes') {
      const reg = loadOrScanRegistry(env);
      const homes = {};
      for (const [id, h] of Object.entries(reg.harnesses || {})) {
        if (h?.configDir) homes[id] = h.configDir;
      }
      writeResp({ id: reqId, ok: true, result: { homes, updatedAt: reg.updatedAt || null } });
      return;
    }

    if (op === 'get-harness') {
      if (!params.id) {
        writeResp({ id: reqId, ok: false, error: { code: 'INVALID_PARAMS', message: 'Missing param "id"', retryable: false } });
        return;
      }
      const det = getHarnessDetail(params.id, { env, rescan: false, icons: params.icons });
      let harness = null;
      if (det.ok && det.harness) {
        const { rulebookAdapter: _ra, rulebookInitialized: _ri, ...rest } = det.harness;
        harness = {
          ...rest,
          configDir: det.harness.configDir ?? det.harness.paths?.configDir?.path ?? null,
          version: det.harness.version ?? det.harness.binaries?.[0]?.version ?? null,
          adapter: det.harness.adapter ?? null,
          metadata:
            det.harness.metadata && typeof det.harness.metadata === 'object' && !Array.isArray(det.harness.metadata)
              ? det.harness.metadata
              : null,
          detected: Boolean(det.harness.detected),
        };
      }
      writeResp({ id: reqId, ok: true, result: { harness } });
      return;
    }

    if (op === 'scan') {
      const theme = iconTheme(params.icons);
      if (params.scope === 'project' && params.repoRoot) {
        const ws = scanWorkspace(params.repoRoot, { env, emitEvents: false });
        const detectedIds = ws.workspace?.detectedIds || [];
        writeResp({
          id: reqId,
          ok: true,
          result: { detectedIds, ...iconIndex(detectedIds, theme), updatedAt: ws.workspace?.updatedAt || new Date().toISOString() },
        });
        return;
      }
      const { registry } = scanSystem({ env, skipVersionExec: true, emitEvents: false });
      const { detectedIds, updatedAt } = registry;
      writeResp({
        id: reqId,
        ok: true,
        result: { detectedIds, ...iconIndex(detectedIds, theme), updatedAt },
      });
      return;
    }

    if (op === 'discover-unknown') {
      const out = discoverUnknownHarnesses({ repoRoot: params.repoRoot || null, env });
      writeResp({ id: reqId, ok: true, result: { candidates: out.candidates || [] } });
      return;
    }

    writeResp({
      id: reqId,
      ok: false,
      error: { code: 'UNSUPPORTED_OP', message: `Unsupported op "${op}"`, retryable: false },
    });
  } catch (err) {
    if (err instanceof InvalidModelRequest || err instanceof InvalidIconTheme) {
      writeResp({ id: reqId, ok: false, error: { code: 'INVALID_PARAMS', message: err.message, retryable: false } });
      return;
    }
    writeResp({
      id: reqId,
      ok: false,
      error: { code: 'INTERNAL', message: err.message || String(err), retryable: false },
    });
  }
}

await main();
