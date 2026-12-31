const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { EventEmitter } = require('node:events');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..'), 'plugins');
globalThis.__claudePlugins = { dir: root, entries: new Map() };
const tick = () => new Promise(resolve => setImmediate(resolve));
class Port { postMessage() {} close() {} }

async function check(name) {
  const pluginDir = path.join(root, name), plugin = require(pluginDir);
  const userDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'windows-'));
  const script = fs.readFileSync(path.join(pluginDir, name === 'Bots' ? 'page/main.js' : 'page.js'), 'utf8');
  const page = (url = 'https://claude.ai/new') => Object.assign(new EventEmitter(), {
    getURL: () => url, isDestroyed: () => false, calls: [], boots: [],
    async executeJavaScript(code, gesture) {
      this.calls.push(code);
      if (code.includes(script)) { this.boots.push(gesture); return true; }
    },
  });
  const app = new EventEmitter(), first = page(), other = page('https://example.org/'), all = [first, other];
  const manager = Object.assign(new EventEmitter(), { sessions: new Map(), availableCodeModelIds: [], setAvailableCodeModels() {}, sessionQuerySpawner: { spawnSessionQuery() {} } });
  manager.sessionModelSettings = new class { childModel() {} setModel() {} };
  manager.applyModelByRestart = () => {};
  const ctx = { pluginDir, userDir, log() {}, modules: { chat: { exports: { claudeCodeSessionManager: manager } } },
    electron: { app, webContents: { getAllWebContents: () => all }, MessageChannelMain: class { port1 = new Port(); port2 = new Port(); } },
    venclave: { setting: async () => '', get: async () => {}, notice: async () => {} } };
  try {
    for (let start = 1; start <= 2; start++) {
      await plugin.start(ctx);
      if (start === 1) { all.push(page()); app.emit('web-contents-created', {}, all[2]); }
      for (let load = 1; load <= 2; load++) {
        if (load === 2) for (const wc of all) wc.emit('dom-ready');
        await tick();
        for (const wc of [first, all[2]]) assert.deepEqual(wc.boots, Array(2 * (start - 1) + load).fill(name === 'TurnCost' ? undefined : true), name);
        assert.equal(other.calls.length, 0, name);
      }
      await plugin.stop();
      await tick();
      const fresh = page(), before = all.map(w => w.calls.length);
      app.emit('web-contents-created', {}, fresh);
      for (const wc of all) wc.emit('dom-ready');
      await tick();
      assert.equal(fresh.calls.length, 0, name);
      assert.deepEqual(all.map(w => w.calls.length), before, name);
    }
  } finally { await plugin.stop(); fs.rmSync(userDir, { recursive: true, force: true }); }
}

(async () => {
  for (const name of ['ContextView', 'SmoothSidebar', 'ReloadChat', 'ToThisPC', 'Inbox', 'TurnCost', 'ChatSearch', '_core/SettingsTab', '_core/Themes', 'Limits', 'Bots', 'Providers']) await check(name);
  console.log('window lifecycles passed');
})();
