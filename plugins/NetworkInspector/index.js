'use strict';
const fs = require('fs');
const path = require('path');
const { definePlugin } = require('../_api');

let active = null;

function appendLog(file, event) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (stat && stat.size > 16 * 1024 * 1024) fs.truncateSync(file, 0);
    fs.appendFileSync(file, JSON.stringify(event) + '\n', 'utf8');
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
    const wrapped = async function fetch(input, init) {
      const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      const url = String(typeof input === 'string' ? input : (input && input.url) || '');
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
    active = { net, original, wrapped, networkLog, file };
    ctx.log('enabled; logging to ' + file);
  },
  stop(ctx) {
    if (!active) return;
    const state = active;
    active = null;
    try { if (state.net.fetch === state.wrapped) state.net.fetch = state.original; } catch (e) {}
    if (globalThis.__venclaveNetworkLog === state.networkLog) delete globalThis.__venclaveNetworkLog;
    ctx.log('disabled');
  },
  status() {
    return active ? { active: true, file: active.file } : { active: false };
  },
});
