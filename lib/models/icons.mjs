// @ts-check
/** @import { HarnessIcon, IconFields, IconIndex, IconTheme } from './contracts.mjs' */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import manifest from '../../catalog/icons/manifest.json' with { type: 'json' };

const themes = /** @type {const} */ (['light', 'dark']);
export const iconOption = /** @type {const} */ ({
  feature: 'harness-icons',
  flag: '--icons',
  usage: `[--icons ${themes.join('|')}]`,
  schema: {
    type: 'string', enum: themes,
    description: 'Select a theme for harness and picker provider icon references. Full results include PNGs.',
  },
});

export class InvalidIconTheme extends Error {
  constructor() { super('Expected ' + iconOption.usage); }
}

/** @param {unknown} value @returns {IconTheme | undefined} */
export function iconTheme(value) {
  if (value === undefined) return undefined;
  const theme = themes.find(item => item === value);
  if (!theme) throw new InvalidIconTheme();
  return theme;
}

/** @typedef {(typeof manifest)[number]} Asset */
/** @typedef {(file: URL) => Buffer} ImageReader */
/** @typedef {(id: string, theme: IconTheme | undefined) => IconFields} IconResolver */

/** @param {ImageReader} read @returns {IconResolver} */
export function createIconResolver(read) {
  /** @type {Map<string, HarnessIcon>} */
  const cache = new Map();
  const fallback = manifest.find(asset => asset.id === 'generic');

  /** Only the packaged manifest selects files. No path, URL or image from a discovery result is trusted.
   * @param {Asset | undefined} asset @returns {HarnessIcon | undefined} */
  function image(asset) {
    if (!asset || !/^[a-z0-9-]+\.png$/.test(asset.file)) return undefined;
    const cached = cache.get(asset.file);
    if (cached) return cached;
    try {
      const bytes = read(new URL('../../catalog/icons/' + asset.file, import.meta.url));
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      if (sha256 !== asset.sha256) return undefined;
      const icon = Object.freeze({
        mimeType: 'image/png', base64: bytes.toString('base64'), sha256, fallback: asset === fallback,
      });
      cache.set(asset.file, icon);
      return icon;
    } catch {
      return undefined;
    }
  }

  /** @param {string} id @param {IconTheme | undefined} theme @returns {IconFields} */
  return function resolveIcon(id, theme) {
    if (!theme) return {};
    const selected = manifest.find(item => item.id === id && (item.theme === theme || item.theme === 'any'));
    const icon = image(selected) ?? image(fallback);
    return icon ? { icon } : {};
  };
}

export const iconFields = createIconResolver(file => readFileSync(file));

/** Project onto copies only after registry persistence and change detection.
 * @template {object} T
 * @param {Record<string, T>} rows @param {IconTheme | undefined} theme
 * @returns {Record<string, T & IconFields>} */
export function withIcons(rows, theme) {
  if (!theme) return rows;
  return Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, { ...row, ...iconFields(id, theme) }]));
}

/** For summary operations that return only IDs.
 * @param {readonly string[]} ids @param {IconTheme | undefined} theme @returns {IconIndex} */
export function iconIndex(ids, theme) {
  if (!theme) return {};
  /** @type {Map<string, HarnessIcon>} */
  const entries = new Map();
  for (const id of ids) {
    const { icon } = iconFields(id, theme);
    if (icon) entries.set(id, icon);
  }
  return { icons: Object.fromEntries(entries) };
}

const iconPrefix = 'harness-detection://icons/';
export const iconTemplate = {
  uriTemplate: iconPrefix + '{sha256}', name: 'Harness icon', mimeType: 'image/png',
};

/** @param {HarnessIcon} icon @returns {string} */
export function iconUri(icon) {
  return iconPrefix + icon.sha256;
}

/** Resolve only verified packaged bytes, even when an asset falls back.
 * @param {unknown} uri @returns {HarnessIcon | undefined} */
export function resourceIcon(uri) {
  const asset = manifest.find(item => iconPrefix + item.sha256 === uri);
  if (!asset) return undefined;
  const { icon } = iconFields(asset.id, asset.theme === 'dark' ? 'dark' : 'light');
  return icon?.sha256 === asset.sha256 ? icon : undefined;
}
