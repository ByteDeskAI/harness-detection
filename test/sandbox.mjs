// @ts-check
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
/** @typedef {{ HOME: string, HARNESS_DETECTION_HOME: string, HARNESS_SPI_HOME: string, PATH: string } & NodeJS.ProcessEnv} TestEnv */
/** @typedef {{ root: string, env: TestEnv }} Sandbox */

/** @param {import('node:test').TestContext} t @returns {Sandbox} */
export function sandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = {
    HOME: root, HARNESS_DETECTION_HOME: path.join(root, 'state'), HARNESS_SPI_HOME: path.join(root, 'spi'),
    PATH: path.join(root, 'bin'), HARNESS_DETECTION_NO_AUTOSTART: '1',
    NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE,
  };
  fs.mkdirSync(env.PATH);
  return { root, env };
}

/** @param {string} file @param {string} [content] @returns {string} */
export function write(file, content = '{}') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

/** @param {string} file @param {string} code @returns {string} */
export function executable(file, code) {
  write(file, '#!' + process.execPath + '\n' + code);
  fs.chmodSync(file, 0o700);
  return file;
}

/** @param {TestEnv} env @param {string[]} args @param {string} [input] @param {number} [status] @returns {string} */
export function invoke(env, args, input = '', status = 0) {
  const [entry, ...rest] = args;
  assert.ok(entry);
  const run = spawnSync(process.execPath, [path.resolve(entry), ...rest], {
    env, input, encoding: 'utf8', timeout: 8000, cwd: env.HOME, killSignal: 'SIGKILL',
  });
  assert.equal(run.status, status, run.error?.message ?? run.stderr);
  return status ? run.stderr : run.stdout;
}
