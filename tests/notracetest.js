// NoTrace under the real plugin host, with stand-ins for Electron, child_process and the flags, on a throwaway folder.
// node tests/notracetest.js [another NoTrace index.js]
const fs = require('fs'), path = require('path'), { EventEmitter } = require('events'), assert = require('assert');
const REPO = path.join(__dirname, '..');
const base = path.join(require('os').tmpdir(), 'venclave-notracetest-' + process.pid); fs.rmSync(base, { recursive: true, force: true });
const P = path.join(base, 'Venclave/plugins'), NT = path.join(P, '_core/NoTrace');
fs.mkdirSync(NT, { recursive: true }); fs.mkdirSync(path.join(base, 'root/loader'), { recursive: true });
fs.cpSync(path.join(REPO, 'src/tools'), path.join(base, 'root/tools'), { recursive: true });
fs.copyFileSync(path.join(REPO, 'plugins/_api.js'), path.join(P, '_api.js'));
fs.copyFileSync(process.argv[2] || path.join(REPO, 'plugins/_core/NoTrace/index.js'), path.join(NT, 'index.js'));
process.env.APPDATA = base;
delete process.env.DISABLE_ERROR_REPORTING;

// Every moment something of the telemetry is opened goes in here.
const opened = [];
let flags = { essential: false, nonessential: false }, upload = true, sentry = false;
Object.defineProperty(globalThis, '__sentryEgressClientOff', { get: () => sentry, set: v => { sentry = v; if (!v) opened.push('sentry'); } });
const crashReporter = { getUploadToServer: () => upload, setUploadToServer: v => { upload = v; if (v) opened.push('crash'); } };
const cp = { execFile(node, [, , e, n], opts, done) {
  const was = flags; flags = { essential: e === 'true', nonessential: n === 'true' };
  if (!flags.essential || !flags.nonessential) opened.push('flags');
  setTimeout(() => done(null, JSON.stringify(was), ''), 20);
} };
const page = Object.assign(new EventEmitter(), { getURL: () => 'https://claude.ai/x', isDestroyed: () => false,
  async executeJavaScript(js) { if (js.includes("('granted')")) opened.push('rum'); } });
const app = new EventEmitter();
let fetchCalls = 0;
const baseFetch = async () => { fetchCalls++; return { status: 200 }; };
const electron = { app, crashReporter, webContents: { getAllWebContents: () => [page] }, net: { fetch: baseFetch } };
const real = require('module').createRequire(__filename);
process.mainModule.require = r => r === 'electron' ? electron : r === 'child_process' ? cp : real(r);
process.getBuiltinModule = () => ({ url: () => 'ws://fake' });   // no real inspector

const nap = () => new Promise(r => setTimeout(r, 100));
const off = () => flags.essential && flags.nonessential && !upload && sentry === true && process.env.DISABLE_ERROR_REPORTING === '1';
const givenBack = () => !flags.essential && !flags.nonessential && upload && sentry === false && process.env.DISABLE_ERROR_REPORTING === undefined;

(async () => {
  const src = fs.readFileSync(path.join(REPO, 'src/tools/plugin-host.js'), 'utf8');
  await new Function('require', '__venclaveRoot', src)(require, path.join(base, 'root'));
  const host = globalThis.__claudePlugins;
  clearInterval(host._watchTimer);
  const stop = async () => { await host._end('NoTrace'); await nap(); };
  const tests = {
    async 'enabled by default, with no extra setting'() {
      const s = host.status('NoTrace'); assert(s.started, s.error);
      assert.equal(s.settings.length, 0); assert(off()); assert.notEqual(electron.net.fetch, baseFetch);
    },
    async 'privacy-sensitive requests are blocked while on'() {
      fetchCalls = 0;
      const blocked = await electron.net.fetch('https://claude.ai/device_check_token', { method: 'POST' });
      assert.equal(blocked.status, 403); assert.equal(fetchCalls, 0);
      const blockedObject = await electron.net.fetch(new URL('https://claude.ai/device_check_token?x=1'));
      assert.equal(blockedObject.status, 403); assert.equal(fetchCalls, 0);
      const allowed = await electron.net.fetch('https://example.com/ok');
      assert.equal(allowed.status, 200); assert.equal(fetchCalls, 1);
    },
    async 'a normal stop gives everything back, also after restarts'() {
      opened.length = 0; await stop();
      assert(givenBack()); assert.equal(electron.net.fetch, baseFetch); assert(opened.includes('rum'));
    },
    async 'stop releases the block even when another wrapper is outside it'() {
      await host.sync(); await nap();
      const inner = electron.net.fetch;
      const outer = (...args) => inner(...args);
      electron.net.fetch = outer;
      fetchCalls = 0;
      await stop();
      const result = await electron.net.fetch('https://claude.ai/device_check_token');
      assert.equal(result.status, 200); assert.equal(fetchCalls, 1);
      electron.net.fetch = baseFetch;
    },
    async 'a second start'() {
      await host.sync(); assert(off()); assert.notEqual(electron.net.fetch, baseFetch);
      await host.entries.get('NoTrace').module.start(host._ctx(host.entries.get('NoTrace')));
      await stop(); assert(givenBack()); assert.equal(electron.net.fetch, baseFetch);
    },
    async 'a start during the give-back waits for it'() {
      await host.sync(); await host._end('NoTrace');
      await new Promise(r => setTimeout(r, 5));
      await host.sync(); await nap();
      assert(off(), 'on after the start: ' + JSON.stringify({ flags, upload, sentry }));
      await stop(); assert(givenBack(), 'after the stop: ' + JSON.stringify({ flags, upload, sentry }));
    },
  };
  let failed = 0;
  for (const [name, test] of Object.entries(tests)) {
    try { await test(); console.log('ok   ' + name); }
    catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message.split('\n').join(' ')); }
  }
  fs.rmSync(base, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
