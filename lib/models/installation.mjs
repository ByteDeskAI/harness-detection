// @ts-check
/** @import { Binary, Definition, Evidence } from './contracts.mjs' */
import fs from 'node:fs';
import path from 'node:path';
import { expandHome } from '../paths.mjs';

/** @param {string} binName @param {NodeJS.ProcessEnv} env @returns {Omit<Binary, "name"> | null} */
export function findExecutableOnPath(binName, env = process.env) {
  const pathVar = env.PATH || env.Path || '';
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of pathVar.split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const full = path.join(dir, `${binName}${ext}`);
      try {
        const st = fs.statSync(full);
        if (!st.isFile()) continue;
        if (process.platform !== 'win32') {
          fs.accessSync(full, fs.constants.X_OK);
        }
        let resolved = full;
        try {
          resolved = fs.realpathSync(full);
        } catch {
          // keep original path
        }
        return { path: full, resolvedPath: resolved, mtimeMs: st.mtimeMs };
      } catch {
        // not executable here
      }
    }
  }
  return null;
}

/** @param {Definition} desc @param {NodeJS.ProcessEnv} env @returns {string} */
export function resolveHarnessGlobalConfigDir(desc, env) {
  for (const envVar of desc.envOverrides?.configDir || []) {
    if (env[envVar]) return path.resolve(env[envVar]);
  }
  return desc.globalPaths.configDir ? expandHome(desc.globalPaths.configDir, env) : '';
}

/** @param {string} spec @param {string} defaultConfigDir @param {string} resolvedConfigDir @param {NodeJS.ProcessEnv} env @returns {string} */
export function remapPathUnderConfigOverride(spec, defaultConfigDir, resolvedConfigDir, env) {
  const expanded = expandHome(spec, env);
  if (!defaultConfigDir || !resolvedConfigDir) return expanded;
  const defaultAbs = expandHome(defaultConfigDir, env);
  if (defaultAbs !== resolvedConfigDir && (expanded === defaultAbs || expanded.startsWith(defaultAbs + path.sep))) {
    return path.join(resolvedConfigDir, path.relative(defaultAbs, expanded));
  }
  return expanded;
}

// Use the scanner's path resolution, but never hash files, load settings or run version commands.
/** @param {Definition} desc @param {NodeJS.ProcessEnv} env @returns {Evidence} */
export function installation(desc, env) {
  const binaries = desc.binaries.flatMap(({ name }) => {
    if (!/^[a-z0-9_.+-]+$/i.test(name)) return [];
    const found = findExecutableOnPath(name, env);
    return found && path.isAbsolute(found.path) ? [{ name, ...found }] : [];
  });
  const app = (desc.apps[process.platform] ?? []).some(p => fs.existsSync(expandHome(p, env)));
  const gp = desc.globalPaths;
  const dir = resolveHarnessGlobalConfigDir(desc, env);
  const configured = Boolean(dir && fs.existsSync(dir))
    || (gp.altConfigDirs ?? []).some(p => fs.existsSync(expandHome(p, env)))
    || [...gp.instructionFiles ?? [], ...gp.rulesDirs ?? [], ...gp.policyDirs ?? []]
      .some(p => fs.existsSync(remapPathUnderConfigOverride(p, gp.configDir, dir, env)));
  return { binaries, app, configured };
}
