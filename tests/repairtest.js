const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { hash } = require('../src/tools/released');
const Module = require("node:module"), load = Module._load;
Module._load = function (name, ...args) { return name === "electron" ? { app: { on() {}, removeListener() {} }, webContents: { getAllWebContents: () => [] } } : load.call(this, name, ...args); };
const home = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'repair-'));
process.env.APPDATA = home;
const root = path.join(home, 'Venclave'), at = name => path.join(root, name);
const files = { '_core/shared.js': 'module.exports = 7;', '_core/Feature/index.js': `module.exports = { name: 'Feature', start() { globalThis.value = require('../shared'); } };` };
const bad = 'globalThis.unchecked = true;';
const list = Object.fromEntries(Object.entries(files).map(([p, text]) => [p, hash(Buffer.from(text))]));
async function boot() {
  if (global.__claudePlugins) clearInterval(global.__claudePlugins._watchTimer);
  delete global.__claudePlugins;
  for (const k of Object.keys(require.cache)) if (k.startsWith(root)) delete require.cache[k];
  await new Function('require', '__venclaveRoot', fs.readFileSync(at('tools/plugin-host.js'), 'utf8'))(require, root);
  await new Promise(resolve => setImmediate(resolve));
  return global.__claudePlugins;
}
(async () => {
  fs.cpSync(path.join(__dirname, '../src/tools'), at('tools'), { recursive: true });
  fs.mkdirSync(at('loader'));
  fs.writeFileSync(at('tools/released.json'), JSON.stringify({ version: '0.2.0', files: list }));
  fs.mkdirSync(at('plugins/_core/Feature'), { recursive: true });
  for (const file of Object.keys(files)) fs.writeFileSync(at('plugins/' + file), bad);
  for (const name of ['a.js', 'b.js', 'Updates/index.js']) {
    fs.mkdirSync(path.dirname(at('plugins/_core/' + name)), { recursive: true });
    fs.writeFileSync(at('plugins/_core/' + name), '1');
    list['_core/' + name] = hash(Buffer.from('1'));
  }
  fs.writeFileSync(at('tools/released.json'), JSON.stringify({ version: '0.2.0', files: list }));
  const offline = async () => { throw Error('offline'); };
  global.fetch = offline;
  const limited = await boot();
  assert.equal(limited.entries.size, 0);
  assert.equal(global.unchecked, undefined);
  assert.match(fs.readFileSync(at('loader/plugins.log'), 'utf8'), /Cannot restore _core\/shared.js: offline/);
  global.fetch = async url => new Response(files[Object.keys(list).find(p => url.endsWith(list[p]))]);
  const online = await boot();
  if (!global.value) console.log(fs.readFileSync(at('loader/plugins.log'), 'utf8').slice(-400));
  assert.equal(global.value, 7); assert(online.entries.get('Feature').started);
  assert.equal(global.unchecked, undefined);
  for (const file of Object.keys(files)) {
    assert(fs.readdirSync(at('updates/backup')).some(folder => {
      const old = at('updates/backup/' + folder + '/' + file);
      return fs.existsSync(old) && fs.readFileSync(old, 'utf8') === bad;
    }));
    fs.unlinkSync(at('plugins/' + file));
  }
  // Simulate exit after backup but before either replacement is renamed into place.
  const rename = fs.renameSync;
  fs.renameSync = (a, b) => {
    if (a.startsWith(at('updates/repair') + path.sep)) throw Error('interrupted');
    return rename(a, b);
  };
  try { await boot(); } finally { fs.renameSync = rename; }
  global.fetch = offline;
  global.value = null;
  assert((await boot()).entries.get('Feature').started);
  assert.equal(global.value, 7);
  console.log('Automatic repair online, offline and after interruption passed');
})().finally(() => {
  clearInterval(global.__claudePlugins?._watchTimer);
  fs.rmSync(home, { recursive: true, force: true });
});
