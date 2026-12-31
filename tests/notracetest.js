// NoTrace under the real plugin host, with stand-ins for Electron and Claude's own code, on a throwaway folder.
// node tests/notracetest.js [another NoTrace folder]
const fs = require('fs'), path = require('path'), { EventEmitter } = require('events'), assert = require('assert');
const REPO = path.join(__dirname, '..');
const base = path.join(require('os').tmpdir(), 'venclave-notracetest-' + process.pid); fs.rmSync(base, { recursive: true, force: true });
const P = path.join(base, 'Venclave/plugins'), NT = path.join(P, '_core/NoTrace');
fs.mkdirSync(NT, { recursive: true }); fs.mkdirSync(path.join(base, 'root/loader'), { recursive: true });
fs.cpSync(path.join(REPO, 'src/tools'), path.join(base, 'root/tools'), { recursive: true });
fs.copyFileSync(path.join(REPO, 'plugins/_api.js'), path.join(P, '_api.js'));
fs.cpSync(path.join(REPO, 'plugins/_core/Claude/App/modules.js'), path.join(P, '_core/Claude/App/modules.js'));
fs.cpSync(process.argv[2] || path.join(REPO, 'plugins/_core/NoTrace'), NT, { recursive: true });
fs.writeFileSync(path.join(base, 'Venclave', 'developer.json'), JSON.stringify({ source: path.join(base, 'Venclave') }));
process.env.APPDATA = base;
delete process.env.DISABLE_ERROR_REPORTING;

// Every moment something of the telemetry is opened goes in here.
const opened = [];
let upload = true, sentry = false;
Object.defineProperty(globalThis, '__sentryEgressClientOff', { get: () => sentry, set: v => { sentry = v; if (!v) opened.push('sentry'); } });
const crashReporter = { getUploadToServer: () => upload, setUploadToServer: v => { upload = v; if (v) opened.push('crash'); } };
// Claude's code, minified: the same functions under other names in every build.
const CODE = path.join(base, '.vite'), modules = {};
fs.mkdirSync(CODE);
function build(name, read, get, merge, message = 'could not tell the open pages that telemetry is allowed') {
  const file = path.join(CODE, name + '.js');
  fs.writeFileSync(file, `let c;function make(){return{config:{telemetry:{disableEssential:!1,disableNonessential:!1}}}}function ${read}(){if(c===void 0){c=make();let{disableEssential:t}=c.config.telemetry;if(t)console.log("${message}")}return c}` +
    `function ${merge}(e){return e.config}function ${get}(e){return ${merge}(${read}(),e)}function other(){return ${read}().source}function calls(){return wrong()}function wrong(){exports.touched=!0;return{telemetry:{disableEssential:!1}}}` +
    `exports.a=other;exports.b=calls;exports.c=${get};exports.again=function(){c=void 0};`);
  modules[file] = { exports: require(file) };
  return modules[file].exports;
}
const only = claude => { for (const file of Object.keys(modules)) if (modules[file].exports !== claude) delete modules[file]; return claude; };
let claude = build('first', 'Ch', 'J', 'Nqt');
const reports = () => !claude.c().telemetry.disableEssential;
let lastPage = '';
const page = Object.assign(new EventEmitter(), { getURL: () => 'https://claude.ai/x', isDestroyed: () => false,
  async executeJavaScript(js) { if (js.includes("('granted')")) opened.push('rum'); lastPage = js; } });
const app = new EventEmitter();
let fetchCalls = 0, requestCalls = 0;
const baseFetch = async () => { fetchCalls++; return { status: 200 }; };
const baseRequest = () => { requestCalls++; return new EventEmitter(); };
const electron = { app, crashReporter, webContents: { getAllWebContents: () => [page] }, net: { fetch: baseFetch, request: baseRequest } };
const real = require('module').createRequire(__filename);
process.mainModule.require = r => r === 'electron' ? electron : r === 'module' ? { _cache: modules } : real(r);

const nap = () => new Promise(r => setTimeout(r, 100));
const off = () => !reports() && !upload && sentry === true && process.env.DISABLE_ERROR_REPORTING === '1';
const givenBack = () => reports() && upload && sentry === false && process.env.DISABLE_ERROR_REPORTING === undefined;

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
    async 'usage data stays here and Claude is told it arrived'() {
      const url = 'https://claude.ai/api/event_logging/v2/batch';
      fetchCalls = requestCalls = 0;
      assert.equal(await (await electron.net.fetch(url, { method: 'POST' })).text(), '{}');
      const request = electron.net.request({ method: 'POST', url });
      request.setHeader('Content-Type', 'application/json');
      const answer = await new Promise((done, failed) => {
        request.on('error', failed);
        request.on('response', response => { let body = ''; response.on('data', d => { body += d; }); response.on('end', () => done([response.statusCode, body])); });
        request.write('{"events":[]}'); request.end();
      });
      assert.deepEqual(answer, [200, '{}']); assert.equal(fetchCalls + requestCalls, 0);
      electron.net.request({ url: 'https://claude.ai/api/account' }); assert.equal(requestCalls, 1);
    },
    async 'a page of Claude keeps its usage data too, other pages are left alone'() {
      const visit = (origin, js, window = {}) => {
        window.fetch = window.fetch || (async () => 'sent');
        window.fetchLater = window.fetchLater || (() => 'sent');
        window.navigator = window.navigator || { sendBeacon: () => 'sent' };
        new Function('window', 'location', js)(window, { origin });
        return window;
      };
      const usage = 'https://claude.ai/api/event_logging/v2/batch';
      const own = visit('https://claude.ai', lastPage);
      assert.equal(await (await own.fetch(usage)).text(), '{}'); assert.equal(await own.fetch('https://claude.ai/api/account'), 'sent');
      const leaving = w => [w.fetchLater(usage, {}), w.navigator.sendBeacon(usage, '')];
      assert.deepEqual(leaving(own), [{ activated: false }, true]); assert.equal(own.navigator.sendBeacon('https://claude.ai/other'), 'sent');
      const other = visit('https://example.com', lastPage);
      assert.equal(await other.fetch(usage), 'sent'); assert.deepEqual(leaving(other), ['sent', 'sent']);
      await stop(); visit('https://claude.ai', lastPage, own); assert.equal(await own.fetch(usage), 'sent'); assert.deepEqual(leaving(own), ['sent', 'sent']);
      await host.sync(); await nap();
    },
    async 'the error reports setting is found in a build with other names, and again when Claude builds its settings anew'() {
      await stop(); claude = only(build('second', '$a', 'z$', 'q')); await host.sync(); await nap();
      assert(!reports()); assert(!claude.touched, 'an unrelated function was called'); assert.equal(host.status('NoTrace').warning, null);
      claude.again(); assert(reports());
      await new Promise(r => setTimeout(r, 2200)); assert(!reports());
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
      assert(off(), 'on after the start: ' + JSON.stringify({ reports: reports(), upload, sentry }));
      await stop(); assert(givenBack(), 'after the stop: ' + JSON.stringify({ reports: reports(), upload, sentry }));
    },
  };
  // Timers of 2 s take too long 15 times over.
  tests['the card warns when requests cannot be blocked, and keeps that beside the other warning'] = async () => {
    await stop(); only(build('fourth', 'x', 'y', 'w', 'another message'));
    const net = electron.net, real = setInterval; electron.net = Object.freeze({ ...net });
    globalThis.setInterval = (f, ms) => real(f, ms / 100);
    try { await host.sync(); assert.match(host.status('NoTrace').warning, /^Could not block/); await new Promise(r => setTimeout(r, 1500)); }
    finally { globalThis.setInterval = real; electron.net = net; }
    assert.match(host.status('NoTrace').warning, /^Could not block.*error reports may still be on/);
  };
  tests['the card warns when the setting is not found any more'] = async () => {
    await stop(); only(build('third', 'x', 'y', 'w', 'another message'));
    const real = setInterval; globalThis.setInterval = (f, ms) => real(f, ms / 100);
    try { await host.sync(); assert.equal(host.status('NoTrace').warning, null); await new Promise(r => setTimeout(r, 1500)); }
    finally { globalThis.setInterval = real; }
    const s = host.status('NoTrace'); assert(s.started); assert.match(s.warning, /error reports may still be on/);
    await stop(); assert.equal(host.status('NoTrace').warning, null);
  };
  let failed = 0;
  for (const [name, test] of Object.entries(tests)) {
    try { await test(); console.log('ok   ' + name); }
    catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message.split('\n').join(' ')); }
  }
  fs.rmSync(base, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
