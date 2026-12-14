// @ts-check
/** @import { Outcome, ProcessRequest } from './contracts.mjs' */
import { spawn } from 'node:child_process';
import http from 'node:http';

const limit = 4 * 1024 * 1024;
const signedOut = /\b(?:not (?:logged|signed) in|not authenticated|unauthenticated|login required|authentication required|please (?:log|sign) in)\b/i;

/** @param {ProcessRequest} request @returns {Promise<Outcome<string>>} */
export function execute({ command, args, input, env, cwd, timeoutMs }) {
  return new Promise(resolve => {
    const group = process.platform !== 'win32';
    const child = spawn(command, args, {
      cwd, env, shell: false, windowsHide: true, detached: group, stdio: 'pipe',
    });
    let done = false;
    let size = 0;
    let diagnostic = '';
    /** @type {Buffer[]} */
    const chunks = [];
    const timer = setTimeout(() => finish({ ok: false, reason: 'timeout' }), timeoutMs);

    /** @param {Outcome<string>} result */
    function finish(result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (child.pid && (child.exitCode === null || (!result.ok && result.reason === 'timeout'))) {
        try {
          if (group) process.kill(-child.pid, 'SIGKILL');
          else child.kill('SIGKILL');
        } catch { /* already exited */ }
      }
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      resolve(result);
    }
    /** @param {Buffer} chunk */
    function withinBudget(chunk) {
      size += chunk.length;
      if (size > limit) finish({ ok: false, reason: 'output-limit' });
      return !done;
    }
    child.stdout.on('data', chunk => { if (withinBudget(chunk)) chunks.push(chunk); });
    child.stderr.on('data', chunk => {
      if (withinBudget(chunk) && diagnostic.length < 4096) diagnostic += chunk.toString('utf8', 0, 4096);
    });
    child.once('error', () => finish({ ok: false, reason: 'failed' }));
    child.once('close', code => {
      if (done) return;
      const value = Buffer.concat(chunks).toString('utf8').trim();
      if ((code !== 0 || !value || !/^[{[]/.test(value)) && signedOut.test(diagnostic + '\n' + value.slice(0, 4096))) {
        finish({ ok: false, reason: 'signed-out' });
      } else if (code !== 0) finish({ ok: false, reason: 'failed' });
      else finish({ ok: true, value });
    });
    child.stdin.on('error', () => { /* the process may exit before reading stdin */ });
    child.stdin.end(input);
  });
}

// Only read metadata from a running loopback server. Never follow redirects or launch the CLI.
/** @param {number} timeoutMs @param {string} [model] @returns {Promise<Outcome<string>>} */
export function ollamaMetadata(timeoutMs, model) {
  return new Promise(resolve => {
    const endpoint = model ? 'show' : 'tags';
    const request = http.request('http://127.0.0.1:11434/api/' + endpoint, {
      agent: false, method: model ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' },
    }, response => {
      if (response.statusCode !== 200) return finish({ ok: false, reason: 'offline' });
      /** @type {Buffer[]} */
      const chunks = [];
      let size = 0;
      response.on('error', offline);
      response.on('data', chunk => {
        size += chunk.length;
        if (size > limit) finish({ ok: false, reason: 'output-limit' });
        else chunks.push(chunk);
      });
      response.on('end', () => finish({ ok: true, value: Buffer.concat(chunks).toString('utf8') }));
    });
    const timer = setTimeout(() => finish({ ok: false, reason: 'timeout' }), timeoutMs);
    function offline() { finish({ ok: false, reason: 'offline' }); }
    /** @param {Outcome<string>} result */
    function finish(result) {
      clearTimeout(timer);
      request.destroy();
      resolve(result);
    }
    request.once('error', offline);
    request.end(model ? JSON.stringify({ model }) : undefined);
  });
}
