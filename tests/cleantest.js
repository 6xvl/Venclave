// The WindowClean plugin with a pretend window and a clock that is moved.   node cleantest.js
const assert = require('assert'), plugin = require('../plugins/WindowClean');
const real = { setTimeout, clearTimeout, setInterval, clearInterval };
let now = 0, n = 1; Date.now = () => now; const timers = new Map();
global.setTimeout = (f, ms) => { timers.set(n, { f, at: now + ms }); return n++; };
global.setInterval = (f, ms) => { timers.set(n, { f, at: now + ms, every: ms }); return n++; };
global.clearTimeout = global.clearInterval = id => timers.delete(id);
const settle = () => new Promise(r => setImmediate(() => setImmediate(r)));
const go = async s => { const end = now + s * 1000; for (;;) { const t = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!t) break; now = t[1].at; if (t[1].every) t[1].at += t[1].every; else timers.delete(t[0]); t[1].f(); await settle(); } now = end; };
(async () => {
  let mb = 1100, idle = 0, attached = false, cleaned = 0, mode = '', pid = 7, sound = false, small = false, hung = false, others = 0, back = false; const log = [], gone = new Set();
  const page = { isCurrentlyAudible: () => sound, isDestroyed: () => false, getURL: () => 'https://claude.ai/x', getOSProcessId: () => pid, debugger: { isAttached: () => attached, attach() { assert(!attached); attached = true; }, detach() { attached = false; }, once: (_, f) => gone.add(f), removeListener: (_, f) => gone.delete(f),
    sendCommand: async m => { assert.equal(m, 'HeapProfiler.collectGarbage'); if (mode === 'silent') return new Promise(() => {}); if (mode === 'broken') throw new Error('gone'); cleaned++; mb = 690; } } };
  const other = { ...page, getOSProcessId: () => 5, debugger: { ...page.debugger, sendCommand: async () => { others++; if (back) idle = 0; if (hung) return new Promise(() => {}); } } };
  const ctx = { log: x => log.push(x), venclave: { setting: async k => ({ grown: 100 })[k] }, electron: { powerMonitor: { getSystemIdleTime: () => idle }, app: { getAppMetrics: () => [{ pid: 5, memory: { privateBytes: 200 * 1024 } }, { pid, memory: { privateBytes: mb * 1024 } }] }, webContents: { getAllWebContents: () => [{ isDestroyed: () => true }, { isDestroyed: () => false, isCurrentlyAudible: () => false, getURL: () => 'file:///x' }, ...(small ? [other] : []), page] } } };
  await plugin.start(ctx);
  await go(300); assert.equal(cleaned, 0, 'never while someone is there');
  idle = 25; sound = true; await go(100); assert.equal(cleaned, 0, 'not while something is heard'); sound = false; await go(40); assert.equal(cleaned, 1); assert(!attached); assert.match(log.pop(), /1100 -> 690/);
  await go(600); assert.equal(cleaned, 1, 'not again without a reason'); mb = 780; await go(60); assert.equal(cleaned, 1); mb = 800; await go(40); assert.equal(cleaned, 2);
  mb = 500; await go(40); mb = 610; await go(40); assert.equal(cleaned, 3, 'measured from its smallest size');
  pid = 8; mb = 400; await go(40); assert.equal(cleaned, 4, 'a new window'); log.length = 0;
  mb = 1200; attached = true; await go(100); assert.equal(cleaned, 4); assert(attached, 'an inspector in use is left alone'); attached = false;
  mode = 'silent'; await go(50); assert(!attached); assert.match(log.pop(), /did not answer/);
  await go(500); assert.equal(log.length, 0, 'not at once again'); await go(120); assert.match(log.pop(), /did not answer/);
  mode = 'broken'; await go(640); assert(!attached); assert.match(log.pop(), /gone/); assert.equal(gone.size, 0);
  mode = ''; small = true; mb = 1300; await go(640); assert.equal(cleaned, 5, 'the large one behind a small one'); small = false; mb = 1300;
  // The user is back after the first of two; and one that hangs doesn't keep the other from its turn.
  mb = 690; await go(40); small = true; pid = 9; mb = 1300; others = 0; back = true; await go(40); assert.equal(others, 1); await go(300); assert.equal(cleaned, 5); back = false; idle = 25; await go(40); assert.equal(cleaned, 6);
  small = false; await go(40); small = true; hung = true; pid = 10; mb = 1300; await go(100); assert.equal(cleaned, 7); hung = false; small = false; log.length = 0; mb = 1300;
  mode = 'silent'; await go(31); assert(attached); plugin.stop(); assert(!attached, 'let go of when turned off'); mode = ''; await go(300); assert.equal(cleaned, 7); assert.equal(timers.size, 0);
  const early = plugin.start(ctx); plugin.stop(); await early; assert.equal(timers.size, 0);
  await assert.rejects(plugin.start({ ...ctx, venclave: { setting: async () => undefined } })); plugin.stop();
  Object.assign(global, real); console.log('clean ok');
})().catch(e => { console.log(e.stack.slice(0, 700)); process.exit(1); });
