// @ts-check
// Run the installed Pi distribution's own helper out of process, under the same
// timeout and output limits as the metadata CLI. No resolution from the workspace.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { json, object } from './normalize.mjs';

/** @param {string} executable @returns {Promise<void>} */
async function main(executable) {
  const match = /^(.*[/\\](@earendil-works|@mariozechner)[/\\]pi-coding-agent)[/\\]dist[/\\](?:bundle[/\\])?cli\.js$/.exec(executable);
  if (!match?.[1] || !match[2]) return;
  const relative = path.join(match[2], 'pi-ai', 'dist', 'models.js');
  const nested = path.join(match[1], 'node_modules', relative);
  const file = fs.existsSync(nested) ? nested : path.resolve(match[1], '..', '..', relative);
  const api = await import(pathToFileURL(file).href);
  const helper = api.getSupportedThinkingLevels;
  const rows = json(fs.readFileSync(0, 'utf8'));
  if (typeof helper !== 'function' || !Array.isArray(rows)) return;
  const values = rows.map((row) => object(row) && typeof row.reasoning === 'boolean' ? helper(row) : null);
  process.stdout.write(JSON.stringify(values));
}

main(process.argv[2] ?? '').catch(() => { process.exitCode = 1; });
