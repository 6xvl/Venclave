'use strict';
const fs = require('fs');
const path = require('path');
const { definePlugin } = require('../_api');

let active = null;

function requestUrl(input) {
  if (typeof input === 'string') return input;
  if (input && typeof input === 'object') {
    if (typeof input.url === 'string') return input.url;
    if (typeof input.href === 'string') return input.href;
  }
  return String(input || '');
}

function safeUrl(input) {
  const raw = requestUrl(input);
  try {
    const parsed = new URL(raw);
    const pathname = parsed.pathname.split('/').map((part) => /^[A-Za-z0-9_-]{24,}$/.test(part) ? '[redacted]' : part).join('/');
    return parsed.origin + pathname;
  } catch (e) {
    return raw.split(/[?#]/, 1)[0];
  }
}

function appendLog(file, event) {
  try {
    const safe = { ...event };
    if (typeof safe.url === 'string') safe.url = safeUrl(safe.url);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (stat && stat.size > 16 * 1024 * 1024) fs.truncateSync(file, 0);
    fs.appendFileSync(file, JSON.stringify(safe) + '\n', 'utf8');
  } catch (e) {}
}

module.exports = definePlugin({
  name: 'NetworkInspector',
  description: 'Read-only local log of Claude network requests (method, URL, status, timing). No request is blocked or changed.',
  defaultEnabled: false,
  start(ctx) {
    if (active) return;
    const net = ctx.electron && ctx.electron.net;
    if (!net || typeof net.fetch !== 'function') {
      ctx.log('electron.net.fetch is unavailable');
      return;
    }
    const file = path.join(ctx.gate.dataDir, 'NetworkInspector.jsonl');
    const original = net.fetch;
    const log = (event) => appendLog(file, event);
    let logging = true;
    const wrapped = async function fetch(input, init) {
      if (!logging) return original.apply(this, arguments);
      const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      const url = requestUrl(input);
      const started = Date.now();
      try {
        const response = await original.apply(this, arguments);
        log({ at: new Date().toISOString(), pid: process.pid, method, url, status: response && response.status, ms: Date.now() - started });
        return response;
      } catch (e) {
        log({ at: new Date().toISOString(), pid: process.pid, method, url, error: String(e && e.message || e), ms: Date.now() - started });
        throw e;
      }
    };
    try {
      net.fetch = wrapped;
      if (net.fetch !== wrapped) {
        ctx.log('could not wrap electron.net.fetch');
        return;
      }
    } catch (e) {
      ctx.log('could not wrap electron.net.fetch: ' + e.message);
      return;
    }
    const networkLog = (event) => log({ at: new Date().toISOString(), pid: process.pid, ...event });
    globalThis.__venclaveNetworkLog = networkLog;
    active = { net, original, wrapped, networkLog, file, disable: () => { logging = false; } };
    ctx.log('enabled; logging to ' + file);
  },
  stop(ctx) {
    if (!active) return;
    const state = active;
    active = null;
    state.disable();
    try { if (state.net.fetch === state.wrapped) state.net.fetch = state.original; } catch (e) {}
    if (globalThis.__venclaveNetworkLog === state.networkLog) delete globalThis.__venclaveNetworkLog;
    ctx.log('disabled');
  },
  status() {
    return active ? { active: true, file: active.file } : { active: false };
  },
});
