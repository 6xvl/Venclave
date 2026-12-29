// The updater with the real plugin host in a temp folder and a stand-in for GitHub; nothing here reaches the network.
//   node updatestest.js [folder for pictures]
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert'), Module = require('module'), { createHash } = require('crypto');
const edge = require('./edge');
const REPO = path.join(__dirname, '..'), shots = process.argv[2];
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'venclave-updates-')), ROOT = path.join(HOME, 'Venclave');
process.env.APPDATA = HOME;
process.setMaxListeners(0);   // the host is loaded for every start
Object.defineProperty(process, 'resourcesPath', { value: path.join(HOME, 'claude'), configurable: true });
const nap = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, fn, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await nap(40)) if (await fn()) return; throw new Error('never: ' + what); };
const sha = data => createHash('sha1').update(`blob ${Buffer.byteLength(data)}\0`).update(data).digest('hex');
const walk = (dir, base = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name), base + e.name + '/') : [base + e.name]);
const RUN = Symbol.for('venclave.updates');

// Claude: one page, which can be a real one in Edge.
let page = null;
const opened = [];
const wc = { isDestroyed: () => false, getURL: () => page ? 'https://claude.ai/x' : 'about:blank', on() {}, once() {}, removeListener() {}, executeJavaScript: code => page.ev(code) };
const electron = { app: { on() {}, removeListener() {} }, webContents: { getAllWebContents: () => [wc] }, shell: { openExternal: u => opened.push(u), openPath() {} } };
const load = Module._load;
Module._load = function (name, ...rest) { return name === 'electron' ? electron : load.call(this, name, ...rest); };

// GitHub: commits are { path: text }, and an answer can be spoilt on its way.
const hub = { commits: {}, tags: {}, main: '', asked: [], down: 0, spoil: null, tree: null };
let count = 0;
function commit(files) { const id = createHash('sha1').update('c' + ++count).digest('hex'); hub.commits[id] = files; return id; }
function treeOf(files) {
  const dirs = new Map();
  for (const [p, t] of Object.entries(files)) { const at = p.split('/'); for (let i = 1; i < at.length; i++) { const d = at.slice(0, i).join('/'); dirs.set(d, (dirs.get(d) || '') + p + sha(t)); } }
  return { truncated: false, tree: [...[...dirs].map(([p, t]) => ({ path: p, mode: '040000', type: 'tree', sha: sha(t) })), ...Object.entries(files).map(([p, t]) => ({ path: p, mode: '100644', type: 'blob', sha: sha(t), size: Buffer.byteLength(t) }))] };
}
const local = globalThis.fetch;   // for the test's own Edge
globalThis.fetch = async (url, { headers, redirect, signal } = {}) => {
  if (url.startsWith('http://127.0.0.1:')) return local(url);
  hub.asked.push({ url, headers });
  assert.equal(redirect, 'error');
  assert.deepEqual(Object.keys(headers).filter(h => !['User-Agent', 'Accept', 'If-None-Match'].includes(h)), []);
  assert.equal(headers['User-Agent'], 'Venclave');
  signal.throwIfAborted();
  if (hub.hold) await new Promise((_r, no) => signal.addEventListener('abort', () => no(signal.reason)));
  if (hub.down === 'offline') throw new TypeError('fetch failed');
  if (hub.down) return new Response('', { status: hub.down });
  const answer = body => { const etag = '"' + sha(body) + '"'; return headers['If-None-Match'] === etag ? new Response(null, { status: 304 }) : new Response(body, { headers: { etag } }); };
  const api = 'https://api.github.com/repos/6xvl/Venclave/', raw = 'https://raw.githubusercontent.com/6xvl/Venclave/';
  const at = n => n === 'main' ? hub.main : hub.tags[n] || n;
  if (url.startsWith(raw)) { const [id, ...p] = url.slice(raw.length).split('/').map(decodeURIComponent), name = p.join('/'), text = hub.commits[id][name]; return new Response(hub.spoil ? hub.spoil(name, text) : text); }
  assert(url.startsWith(api), 'only GitHub is asked: ' + url);
  const what = url.slice(api.length);
  if (what.startsWith('releases')) return answer(JSON.stringify([...Object.keys(hub.tags).map(tag_name => ({ tag_name, draft: false, prerelease: false })), { tag_name: 'v9.0.0', prerelease: true }, { tag_name: 'nightly' }]));
  if (what.startsWith('commits/')) return answer(at(what.slice(8)));
  const t = treeOf(hub.commits[at(/^git\/trees\/([^?]+)/.exec(what)[1])]);
  return answer(JSON.stringify(hub.tree ? hub.tree(t) : t));
};

// A plugin that writes down when its first line runs and when it starts.
globalThis.ran = [];
const plugin = (name, v, on = true) => `globalThis.ran.push('${name} ${v} read');\nmodule.exports = { name: '${name}', description: 'It\\'s ${name}, ${v}.', defaultEnabled: ${on}, start() { globalThis.ran.push('${name} ${v} on'); }, stop() { globalThis.ran.push('${name} ${v} off'); } };\n`;
const real = {};
for (const [from, to] of [['src/tools', 'src/tools/'], ['plugins/_core/Updates', 'plugins/_core/Updates/'], ['plugins/_core/Notices', 'plugins/_core/Notices/'], ['plugins/PluginsV2', 'plugins/PluginsV2/']]) for (const f of walk(path.join(REPO, from))) real[to + f] = fs.readFileSync(path.join(REPO, from, f));
for (const p of ['plugins/_api.js', 'plugins/_core/motion.js', 'plugins/_core/chats.js', 'plugins/_core/updating.js', 'plugins/_core/stage.js']) real[p] = fs.readFileSync(path.join(REPO, p));
const ONE = {
  ...real, 'src/door.js': 'door 1\n', 'src/hook/a.dll': 'dll 1', 'installer/asar_index.js': 'stub 1\n', 'docs/PLUGINS.md': 'guide 1\n', 'plugins/_core/shared.js': 'module.exports = 1;\n',
  'plugins/Alpha/index.js': plugin('Alpha', 1), 'plugins/Alpha/old.js': 'old\n', 'plugins/Alpha/part.js': 'a\nb\n', 'plugins/Beta/index.js': plugin('Beta', 1), 'plugins/Gone/index.js': plugin('Gone', 1), 'plugins/Kept/index.js': plugin('Kept', 1),
};
const without = (files, ...names) => Object.fromEntries(Object.entries(files).filter(([p]) => !names.some(n => p.startsWith(n))));
const TWO = { ...without(ONE, 'plugins/Alpha/old.js'), 'src/door.js': 'door 2\n', 'src/hook/a.dll': 'dll 2', 'src/tools/extra.js': '// new\n', 'docs/PLUGINS.md': 'guide 2\n', 'plugins/_core/shared.js': 'module.exports = 2;\n',
  'plugins/Alpha/index.js': plugin('Alpha', 2), 'plugins/Alpha/part.js': 'a\nb\nc\n', 'plugins/Beta/index.js': plugin('Beta', 2) };
const place = p => p === 'docs/PLUGINS.md' ? 'plugins/README.md' : p.startsWith('src/') ? p.slice(4) : p;
const at = p => path.join(ROOT, p), read = p => fs.readFileSync(at(p), 'utf8'), put = (p, t) => { fs.mkdirSync(path.dirname(at(p)), { recursive: true }); fs.writeFileSync(at(p), t); };
const here = () => Object.fromEntries(walk(ROOT).filter(p => /^(tools|hook|door\.js|plugins)(\/|$)/.test(p)).map(p => [p, sha(fs.readFileSync(at(p)))]));
const should = files => Object.fromEntries(Object.entries(files).filter(([p]) => !p.startsWith('installer/')).map(([p, t]) => [place(p), sha(t)]).sort());
const sorted = o => Object.fromEntries(Object.entries(o).sort());
const intact = (files, why) => assert.deepEqual(sorted(here()), sorted(should(files)), why);

function install(files) {
  fs.rmSync(ROOT, { recursive: true, force: true });
  for (const [p, t] of Object.entries(files)) if (!p.startsWith('installer/')) put(place(p), t);
  fs.mkdirSync(at('loader'), { recursive: true });
  fs.mkdirSync(at('data'), { recursive: true });
  fs.writeFileSync(at('data/Updates.settings.json'), '{"auto":false}');   // each look is asked for, except where that is tested
  fs.mkdirSync(path.join(process.resourcesPath, 'app.asar'), { recursive: true });
  fs.writeFileSync(path.join(process.resourcesPath, 'app.asar', 'index.js'), files['installer/asar_index.js']);
  Object.assign(hub, { commits: {}, tags: {}, asked: [], down: 0, spoil: null, tree: null, hold: false });
}
const host = () => globalThis.__claudePlugins, mod = () => host().entries.get('Updates').module, status = () => mod().status();
async function boot() {
  delete globalThis[RUN]; delete globalThis[Symbol.for('venclave.notices')]; ran.length = 0;
  for (const k of Object.keys(require.cache)) if (k.startsWith(HOME)) delete require.cache[k];
  await new Function('require', '__venclaveRoot', read('tools/plugin-host.js'))(require, ROOT);
  assert(host().entries.get('Updates') && host().entries.get('Updates').started, 'Updates runs: ' + host().lastErrors.get('Updates'));
}
// kill: as if the power went. Windows then takes back what the process listened on.
const net = require('net'), createServer = net.createServer, servers = new Set();
net.createServer = (...args) => { const s = createServer(...args); servers.add(s); s.on('close', () => servers.delete(s)); return s; };
async function quit(kill) {
  clearInterval(host()._watchTimer);
  if (!kill) for (const name of [...host().entries.keys()]) await host()._alone(name, () => host()._end(name));
  else { const e = host().entries.get('PluginsV2'); if (e) await host()._stop(e); for (const s of servers) s.close(); }
  delete globalThis.__claudePlugins;
}

// A start with the settings as they come, and its first look at once. Gives back every notice of this run.
const wait = globalThis.setTimeout, noticed = () => globalThis[Symbol.for('venclave.notices')].list.map(n => n.title);
async function start(settings = {}) {
  put('data/Updates.settings.json', JSON.stringify(settings));
  globalThis.setTimeout = (fn, ms, ...rest) => wait(fn, ms === 5000 ? 30 : ms, ...rest);
  try { await boot(); } finally { globalThis.setTimeout = wait; }
  const queue = require(at('plugins/_core/Notices/queue.js')), said = [], show = queue.show;
  queue.show = (n, how) => { said.push(n); return show(n, how); };
  await until('the first look', () => globalThis[RUN].checked && !status().busy); await nap(100); await until('its end', () => !status().busy);
  return said;
}
const releases = (one, two) => { install(one); hub.tags['v0.1.0'] = commit(one); if (two) hub.tags['v0.2.0'] = hub.main = commit(two); else hub.main = hub.tags['v0.1.0']; };
// Claude's chats, as the app has them.
const chats = [], claude = { sessions: { values: () => chats }, canRestartForModelNow: c => !c.isRunning, restartLosesWorkKind: () => undefined };
require.cache['claude chats'] = { exports: { claudeCodeSessionManager: claude } };

// The first error is the one that is shown: what fails while cleaning up after it is only told when there is no other.
async function cleaning(work, ...cleanups) {
  const errors = [];
  for (const job of [work, ...cleanups]) try { await job(); } catch (e) { errors.push(e); }
  if (errors.length) throw errors[0];
}

const tests = {
  // An update can leave one plugin's folder old and bring the next one: what several need belongs beside the folders.
  'no plugin newly requires a file in another one\'s folder'() {
    const { unit } = require('../plugins/_core/Updates/rules'), found = new Set();
    for (const f of walk(path.join(REPO, 'plugins')).map(f => 'plugins/' + f.replace(/\\/g, '/')).filter(f => /\.[cm]?[jt]s$/.test(f)))
      for (const [, to] of fs.readFileSync(path.join(REPO, f), 'utf8').matchAll(/(?:require\(|from |import\()\s*['"`](\.[^'"`]+)['"`]/g)) {
        const full = path.posix.join(path.posix.dirname(f), to), other = unit(full + (fs.existsSync(path.join(REPO, full + '.js')) ? '.js' : '/index.js'));
        if (unit(f) !== other && !['shared', 'guide'].includes(other)) found.add(unit(f) + ' > ' + full);
      }
    // Only ever fewer.
    assert.deepEqual([...found].sort(), ['plugins/_core/updates > plugins/_core/Notices/queue', 'plugins/providers > plugins/ChatSearch/call-line', ...['', '/app', '/keys', '/providers/deepseek'].map(p => 'plugins/smartrouter > plugins/Providers' + p)]);
  },

  'the rules, as a table'() {
    const R = require('../plugins/_core/Updates/rules'), hash = require('../plugins/_core/Updates/hash');
    assert.equal(hash(Buffer.from('hello\n')).sha, 'ce013625030ba8dba906f756967f9e9ca394464a');
    assert.equal(hash(Buffer.from('hello\r\n')).lf, 'ce013625030ba8dba906f756967f9e9ca394464a');
    for (const [a, b, yes] of [['v0.1.10', 'v0.1.9', 1], ['0.2.0', '0.1.9', 1], ['v0.1.6', '0.1.6', 0], ['v0.1.5', 'v0.1.6', 0], ['v1.0.0', '', 1], ['nonsense', '', 0], ['v1.0', '0.1.0', 0]]) assert.equal(R.newer(a, b), !!yes, a + ' ' + b);
    const files = o => new Map(Object.entries(o).map(([to, s]) => [to.toLowerCase(), { to, sha: s, lf: s }]));
    const P = 'plugins/a/x.js', X = 'plugins/A/x.js', Y = 'plugins/A/y.js', NOTE = 'plugins/A/note.txt';
    const release = (target, local, known, fresh) => { const r = R.releasePlan({ target: files(target), version: 'v2.0.0', local: files(local), known, fresh }); return [r.put.map(f => f.to), r.drop.map(f => f.to), r.kept]; };
    for (const [why, args, want] of [
      ['unchanged is updated', [{ [X]: '2' }, { [X]: '1' }, { [P]: ['1'] }], [[X], [], {}]],
      ['the same stays', [{ [X]: '1' }, { [X]: '1' }, {}], [[], [], {}]],
      ['changed by the user', [{ [X]: '2' }, { [X]: 'mine' }, { [P]: ['1'] }], [[], [], { 'plugins/a': 'changed' }]],
      ['only an own file differs', [{ [X]: '2', [Y]: '1' }, { [X]: '2', [Y]: '1', [NOTE]: 'mine' }, {}], [[], [], {}]],
      ['one changed file keeps the whole plugin', [{ [X]: '2', [Y]: '2' }, { [X]: '1', [Y]: 'mine' }, { [P]: ['1'] }], [[], [], { 'plugins/a': 'changed' }]],
      ['an extra file is in nobody\'s way', [{ [X]: '2' }, { [X]: '1', [NOTE]: 'mine' }, { [P]: ['1'] }], [[X], [], {}]],
      ['a file the release no longer has', [{ [X]: '1' }, { [X]: '1', [Y]: '1' }, { 'plugins/a/y.js': ['1'] }], [[], [Y], {}]],
      ['a link is the user\'s', [{ [X]: '2' }, { [X]: null }, { [P]: ['1'] }], [[], [], { 'plugins/a': 'link' }]],
      ['a plugin that was thrown away stays away', [{ [X]: '2' }, {}, { [P]: ['1'] }], [[], [], {}]],
      ['one from main after that release isn\'t set back', [{ [X]: '1' }, { [X]: '2' }, { [P]: ['1', '2'] }, { 'plugins/a': 'v2.0.0' }], [[], [], {}]],
      ['a new core plugin comes', [{ 'plugins/_core/N/i.js': '1' }, {}, {}], [['plugins/_core/N/i.js'], [], {}]],
      ['an old core plugin goes', [{}, { 'plugins/_core/N/i.js': '1' }, { 'plugins/_core/n/i.js': ['1'] }], [[], ['plugins/_core/N/i.js'], {}]],
      ['under a linked folder', [{ [X]: '2', 'plugins/_core/N/i.js': '2', 'plugins/s.js': '2' }, { plugins: null }, { [P]: ['1'] }], [[], [], { 'plugins/a': 'link', 'plugins/_core/n': 'link', shared: 'link' }]],
      ['a plugin that is a link', [{ [X]: '2' }, { 'plugins/A': null }, {}], [[], [], { 'plugins/a': 'link' }]],
      ['an extra link', [{ [X]: '2' }, { [X]: '1', 'plugins/A/mine': null }, { [P]: ['1'] }], [[X], [], {}]],
      ['a changed shared file holds the plugins, not what runs', [{ [X]: '2', 'plugins/s.js': '2', 'door.js': '2' }, { [X]: '1', 'plugins/s.js': 'mine', 'door.js': '1' }, { [P]: ['1'], 'plugins/s.js': ['1'], 'door.js': ['1'] }], [['door.js'], [], { shared: 'changed', 'plugins/a': 'held' }]],
      ['a changed runtime holds the shared files too', [{ [X]: '2', 'plugins/s.js': '2', 'door.js': '2', 'plugins/README.md': '2' }, { [X]: '1', 'plugins/s.js': '1', 'door.js': 'mine', 'plugins/README.md': '1' }, { [P]: ['1'], 'plugins/s.js': ['1'], 'door.js': ['1'], 'plugins/readme.md': ['1'] }], [['plugins/README.md'], [], { runtime: 'changed', shared: 'held', 'plugins/a': 'held' }]],
      ['a changed shared file without news holds nobody', [{ [X]: '2', 'plugins/s.js': '1' }, { [X]: '1', 'plugins/s.js': '1' }, { [P]: ['1'] }], [[X], [], {}]],
      ['the user\'s own core plugin stays', [{}, { 'plugins/_core/N/i.js': '1' }, {}], [[], [], {}]],
    ]) assert.deepEqual(release(...args), want, why);
    const list = (main, local, known, more = {}) => { const r = R.listPlan({ main: { files: files(main), folders: new Map(Object.keys(main).map(p => [p.toLowerCase().split('/').slice(0, 2).join('/'), { name: p.split('/')[1], tree: 't' }])) }, local: files(local), known, ...more }); return [r.add, r.remove, r.kept, r.withdraw]; };
    const A = 'plugins/a';
    for (const [why, args, want] of [
      ['new', [{ [X]: '1' }, {}, {}], [[A], [], {}, []]],
      ['waiting already', [{ [X]: '1' }, {}, {}, { waiting: { [A]: { tree: 't' } } }], [[], [], {}, []]],
      ['waiting, and changed on GitHub', [{ [X]: '1' }, {}, {}, { waiting: { [A]: { tree: 'before' } } }], [[A], [], {}, []]],
      ['waiting, and gone from GitHub', [{}, {}, {}, { waiting: { [A]: { tree: 't' } } }], [[], [], {}, [A]]],
      ['thrown away by the user', [{ [X]: '1' }, {}, {}, { had: [A] }], [[], [], {}, []]],
      ['the user\'s own has that name, in other letters', [{ [X]: '1' }, { [P]: 'mine' }, {}], [[], [], { [A]: 'own' }, []]],
      ['a change of a plugin doesn\'t come this way', [{ [X]: '2' }, { [X]: '1' }, { [P]: ['1'] }], [[], [], {}, []]],
      ['removed', [{}, { [X]: '1' }, { [P]: ['1'] }], [[], [A], {}, []]],
      ['removed, but changed here', [{}, { [X]: 'mine' }, { [P]: ['1'] }], [[], [], { [A]: 'gone' }, []]],
      ['removed, with a file of the user\'s', [{}, { [X]: '1', [NOTE]: 'mine' }, { [P]: ['1'] }], [[], [], { [A]: 'gone' }, []]],
      ['under a linked folder', [{ [X]: '1' }, { plugins: null }, {}], [[], [], {}, []]],
      ['a plugin that is a link', [{ [X]: '1' }, { 'plugins/A': null }, {}], [[], [], {}, []]],
      ['never was on GitHub', [{}, { [X]: '1' }, {}], [[], [], {}, []]],
    ]) assert.deepEqual(list(...args), want, why);
    for (const [tag, version, learned, want] of [['v0.2.0', '', ['v0.2.0'], 'newer'], ['v0.2.0', 'v0.1.0', ['v0.2.0'], 'newer'], ['v0.2.0', 'v0.2.0', ['v0.2.0'], 'same'], ['v0.1.0', 'v0.2.0', ['v0.1.0', 'v0.2.0'], 'older'],
      ['v0.1.0', '', ['v0.1.0', 'v0.2.0'], 'older'], ['v0.1.0', 'v0.1.0', ['v0.1.0', 'v0.2.0'], 'older'], ['v0.2.1', 'v0.1.0', ['v0.3.0'], 'newer']]) assert.equal(R.standing(tag, version, learned), want, [tag, version, learned].join());
  },

  'odd lists of files are refused as a whole'() {
    const rules = require('../plugins/_core/Updates/rules'), shapes = require('../plugins/_core/Updates/shapes'), readTree = answer => rules.readTree(shapes.check('tree', answer));
    const good = { path: 'plugins/PluginsV2', mode: '040000', type: 'tree', sha: 'a'.repeat(40) }, f = (p, more) => ({ path: p, mode: '100644', type: 'blob', sha: 'b'.repeat(40), size: 1, ...more });
    const all = (...e) => readTree({ truncated: false, tree: [good, ...e] });
    assert.equal(all(f('plugins/A/index.js'), f('src/hook/x.dll'), f('README.md'), f('src/secret.js')).files.size, 2);
    for (const p of ['plugins/../x.js', 'plugins/A/../../x', 'plugins//x', 'plugins/A/c:x', 'plugins/A\\..\\x', 'plugins/A/nul', 'plugins/A/COM1.js', 'plugins/A/x.', 'plugins/A/x ', 'plugins/A/a\u0000b', 'plugins/ABCDEF~1/x', 'src/tools/../../x', 'examples/../x', 'plugins/A/' + 'x'.repeat(200)]) assert.throws(() => all(f(p)), /odd name/, p);
    for (const p of ['plugins/A/console.js', 'plugins/A/.hidden', 'plugins/A/a b (1).js', 'plugins/A/null.js', 'plugins/A/ä.js']) all(f(p));
    for (const p of ['/plugins/A/x', 'C:/plugins/A/x', '../plugins/A/x']) assert.equal(all(f(p)).files.size, 0, p);
    assert.throws(() => all(f('plugins/A/x', { mode: '120000' })), /link/);
    assert.throws(() => all({ path: 'plugins/A', mode: '160000', type: 'commit', sha: 'b'.repeat(40) }), /link/);
    for (const size of [9 << 20, -1, 1.5, undefined]) assert.throws(() => all(f('plugins/A/x', { size })), /bigger/);
    assert.throws(() => all(...Array.from({ length: 2001 }, (_, i) => f('plugins/A/' + i))), /more/);
    assert.throws(() => all(...Array.from({ length: 9 }, (_, i) => f('plugins/A/' + i, { size: 8 << 20 }))), /more/);
    assert.throws(() => all(f('plugins/A/x'), f('plugins/a/X')), /twice/);
    assert.throws(() => all(f('plugins/A/x', { sha: '../../x' })), /shape/);
    assert.throws(() => readTree({ truncated: true, tree: [good] }), /shape/);
    assert.throws(() => readTree({ truncated: false, tree: [f('plugins/A/x')] }), /look like Venclave/);
  },

  async 'a new plugin waits for the click, and nothing of it runs before'() {
    install(ONE); hub.tags['v0.1.0'] = hub.main = commit(ONE);
    await boot(); await mod().check();
    assert.deepEqual(status().waiting, []); assert.equal(status().offer, null); assert(status().checked);
    const before = here();
    hub.main = commit({ ...ONE, 'plugins/Fresh/index.js': plugin('Fresh', 1), 'plugins/Fresh/lib/a.js': 'a\n' });
    await mod().check();
    assert.deepEqual(status().waiting, [{ name: 'Fresh', description: "It's Fresh, 1." }]);
    host().list(); await nap(1200);
    assert(!ran.some(r => r.startsWith('Fresh')), 'nothing of it ran'); assert.deepEqual(here(), before);
    // It changes on GitHub before anyone turned it on: the newest waits.
    hub.main = commit({ ...ONE, 'plugins/Fresh/index.js': plugin('Fresh', 2) }); await mod().check();
    assert.equal(status().waiting[0].description, "It's Fresh, 2."); assert(!fs.existsSync(at('updates/new/Fresh/lib')));
    // The next start still has it, and the click starts it.
    await quit(); await boot();
    assert.equal(await mod().accept('Fresh'), true); await host().setEnabled('Fresh', true);
    assert(ran.includes('Fresh 2 on')); assert.deepEqual(status().waiting, []);
    // Changed on GitHub: that comes with a release only. Thrown away: it stays away. Gone and back on GitHub: new again.
    hub.main = commit({ ...ONE, 'plugins/Fresh/index.js': plugin('Fresh', 3) }); await mod().check(); assert.match(read('plugins/Fresh/index.js'), /Fresh 2/);
    fs.rmSync(at('plugins/Fresh'), { recursive: true }); hub.main = commit({ ...ONE, 'plugins/Fresh/index.js': plugin('Fresh', 4) }); await mod().check(); assert.deepEqual(status().waiting, []);
    hub.main = commit(ONE); await mod().check(); hub.main = commit({ ...ONE, 'plugins/Fresh/index.js': plugin('Fresh', 5) }); await mod().check(); assert.equal(status().waiting.length, 1);
    hub.main = commit(ONE); await mod().check(); assert.equal(status().waiting.length, 0);
    await quit();
  },

  async 'a removed plugin is stopped and kept in the backup, a changed or own one stays'() {
    install(ONE); hub.tags['v0.1.0'] = hub.main = commit(ONE);
    put('plugins/Kept/index.js', plugin('Kept', 'mine')); put('plugins/Own/index.js', plugin('Own', 'mine')); put('plugins/Beta/index.js', ONE['plugins/Beta/index.js'].replace(/\n/g, '\r\n'));
    await boot(); await mod().check();
    hub.main = commit({ ...without(ONE, 'plugins/Gone', 'plugins/Kept', 'plugins/Beta'), 'plugins/own/index.js': plugin('own', 'theirs') }); await mod().check();
    assert(ran.includes('Gone 1 off')); assert(!host().list().some(p => p.name === 'Gone' || p.name === 'Beta'), 'CRLF is no change');
    assert(walk(at('updates/backup')).some(p => p.endsWith('removed/plugins/Gone/index.js')));
    assert.match(read('plugins/Kept/index.js'), /mine/); assert.match(read('plugins/Own/index.js'), /mine/);
    assert.match(status().notes.kept, /No longer on GitHub/); assert.match(status().notes.own, /Yours stays/); assert.deepEqual(status().waiting, []);
    // Something that no longer looks like Venclave removes nothing.
    hub.main = commit({ 'README.md': 'moved' }); await mod().check(); assert(status().quiet); assert(fs.existsSync(at('plugins/Alpha/index.js')));
    await quit();
  },

  async 'a release: asked, later, updated live, the rest at the next start'() {
    install(ONE); hub.tags['v0.1.0'] = commit(ONE); hub.tags['v0.2.0'] = hub.main = commit(TWO);
    put('plugins/Alpha/custom_system_prompt.txt', 'my own'); put('plugins/Kept/index.js', plugin('Kept', 'mine')); put('plugins/Alpha/part.js', 'a\r\nb\r\n'); put('plugins.json', '{"Beta":false}'); put('config.json', '{"version":"0.1.0"}');
    await boot(); await mod().check();
    assert.deepEqual(status().offer, { version: '0.2.0', files: true, installer: false, kept: 1, held: 0 });
    mod().later(); assert(status().later); await mod().check(); assert(status().later);
    await host().reload('Updates'); await until('later, also when it is loaded anew', () => status().later);
    await quit(); await boot(); await mod().check(); assert(!status().later && status().offer, 'asked again at the next start');
    assert.equal(require(at('plugins/_core/shared.js')), 1);
    const tools = read('tools/languages/gate.js');
    await mod().update();
    assert.deepEqual(status().done, { version: '0.2.0', restart: true, installer: false, seen: false, alone: false }); assert.equal(status().offer, null);
    assert.equal(require(at('plugins/_core/shared.js')), 2, 'no old copy in memory');
    await until('Alpha 2 runs', () => ran.includes('Alpha 2 on')); assert(ran.includes('Alpha 1 off'));
    assert(!fs.existsSync(at('plugins/Alpha/old.js'))); assert.equal(read('plugins/Alpha/custom_system_prompt.txt'), 'my own'); assert.match(read('plugins/Kept/index.js'), /mine/);
    assert.equal(read('plugins.json'), '{"Beta":false}'); assert.equal(read('door.js'), 'door 1\n', 'what runs is not changed under it');
    assert.equal(read('tools/languages/gate.js'), tools);
    await mod().check(); assert.equal(status().offer, null);
    await quit(); await boot();
    assert.equal(read('door.js'), 'door 2\n'); assert.equal(read('hook/a.dll'), 'dll 2'); assert(fs.existsSync(at('tools/extra.js'))); assert.equal(sha(read('tools/plugin-host.js')), sha(TWO['src/tools/plugin-host.js']));
    // A second look finds nothing to do, writes no plugin and downloads nothing.
    await mod().check(); const before = here(); hub.asked.length = 0; await mod().check(); await mod().update();
    assert.equal(status().offer, null); assert.deepEqual(here(), before); assert.equal(hub.asked.length, 2); assert(hub.asked.every(a => a.headers['If-None-Match']));
    await quit();
  },

  async 'a developer\'s PC with newer plugins'() {
    install(TWO); hub.tags['v0.1.0'] = hub.main = commit(ONE);
    put('plugins/AntiCheck/index.js', plugin('AntiCheck', 'private')); const before = here();
    await boot(); await mod().check();
    assert.equal(status().offer, null, 'nothing to ask'); assert.deepEqual(here(), before);
    assert.match(status().notes.alpha, /not the ones from GitHub/); assert(!status().notes.anticheck); assert.deepEqual(status().parts.sort(), ['Venclave itself', 'the files plugins share', 'the guide and examples']);
    // A release changes one it has unchanged, which could need the shared files it has changed.
    hub.tags['v0.2.0'] = hub.main = commit({ ...ONE, 'plugins/Kept/index.js': plugin('Kept', 2) }); await mod().check();
    assert.equal(status().offer, null); assert.deepEqual(here(), before); assert.match(status().notes.kept, /may need/); await quit();
    // With those as they were, only that one is updated.
    install(ONE); Object.assign(hub, { main: commit(ONE) }); hub.tags['v0.1.0'] = hub.main; put('plugins/Alpha/index.js', plugin('Alpha', 'newer')); Object.assign(before, here()); for (const p of Object.keys(before)) if (!fs.existsSync(at(p))) delete before[p];
    await boot(); await mod().check();
    hub.tags['v0.3.0'] = hub.main = commit({ ...ONE, 'plugins/Kept/index.js': plugin('Kept', 3) }); await mod().check();
    assert.equal(status().offer.files, true); await mod().update();
    assert.deepEqual(here(), { ...before, 'plugins/Kept/index.js': sha(plugin('Kept', 3)) }); assert.equal(status().done.restart, false);
    await quit();
  },

  async 'the part inside Claude needs the installer'() {
    install(ONE); hub.tags['v0.1.0'] = commit(ONE); hub.tags['v0.2.0'] = hub.main = commit({ ...ONE, 'installer/asar_index.js': 'stub 2\n' });
    await boot(); await mod().check();
    assert.deepEqual(status().offer, { version: '0.2.0', files: false, installer: true, kept: 0, held: 0 }); assert.equal(mod().page(), 'https://github.com/6xvl/Venclave/releases/tag/v0.2.0');
    fs.writeFileSync(path.join(process.resourcesPath, 'app.asar', 'index.js'), 'stub 2\r\n'); await mod().check(); assert.equal(status().offer, null);
    fs.writeFileSync(path.join(process.resourcesPath, 'app.asar', 'index.js'), 'somebody\'s own'); await mod().check(); assert.equal(status().offer, null);
    await quit();
  },

  async 'offline, limited, private, tampered: nothing changes'() {
    install(ONE); hub.tags['v0.1.0'] = commit(ONE); hub.tags['v0.2.0'] = commit(TWO); hub.main = commit({ ...TWO, 'plugins/Fresh/index.js': plugin('Fresh', 1) });
    await boot();
    for (const down of ['offline', 403, 404, 429, 500]) { hub.down = down; await mod().check(); assert(status().quiet, down); assert.equal(status().offer, null); assert.equal(status().failed, ''); }
    hub.down = 0;
    // The new plugin arrives changed, longer or shorter; then a release does.
    for (const bad of [t => 'X' + String(t).slice(1), t => t + 'more', t => String(t).slice(1)]) { hub.spoil = (n, t) => bad(t); await mod().check(); assert(status().quiet); assert.deepEqual(status().waiting, []); intact(ONE); }
    hub.spoil = null; await mod().check(); assert.equal(status().waiting.length, 1); assert(!status().quiet);
    hub.spoil = (n, t) => n === 'plugins/Beta/index.js' ? String(t).replace('Beta', 'Evil') : t; await mod().update();
    assert.match(status().failed, /did not arrive/); intact(ONE); assert(status().offer);
    // The user edits a file while the release is on its way.
    hub.spoil = (n, t) => { put('plugins/Beta/index.js', 'mine'); return t; }; await mod().update(); assert.match(status().failed, /Files changed/); assert.equal(read('plugins/Beta/index.js'), 'mine');
    put('plugins/Beta/index.js', ONE['plugins/Beta/index.js']); hub.spoil = null; await mod().update(); assert.equal(status().failed, ''); assert(status().done);
    await quit();
  },

  async 'cut off or refused at every single step'() {
    const names = ['renameSync', 'copyFileSync', 'writeSync', 'mkdirSync'], real = Object.fromEntries(names.map(n => [n, fs[n]]));
    const inside = args => args.some(a => typeof a === 'number' || typeof a === 'string' && a.startsWith(ROOT) && !a.includes('state.json') && a !== at('updates') && !a.endsWith('.log'));
    const release = { ...TWO, 'plugins/_core/Updates/index.js': real_('plugins/_core/Updates/index.js') + '\n// 2\n', 'src/tools/plugin-host.js': real_('src/tools/plugin-host.js') + '\n// 2\n' };
    let old = 0, fresh = 0, refused = 0;
    for (const kind of ['cut', 'refused']) {
      for (let n = 1, all = false; !all; n++) {
        install(ONE); hub.tags['v0.1.0'] = commit(ONE); hub.tags['v0.2.0'] = hub.main = commit(release);
        await boot(); await mod().check(); assert(status().offer);
        clearInterval(host()._watchTimer);
        let left = n, dead = false;
        for (const f of names) fs[f] = (...args) => { if (inside(args) && (dead || --left === 0)) { dead = kind === 'cut'; throw Object.assign(new Error('EPERM: ' + f), { code: 'EPERM' }); } return real[f](...args); };
        await mod().update();
        for (const f of names) fs[f] = real[f];
        all = left > 0;
        if (kind === 'refused' && !all) { assert.match(status().failed, /EPERM/); intact(ONE, 'refused at ' + n); refused++; }
        await quit(true); await boot();
        const now = sorted(here()), is = files => JSON.stringify(now) === JSON.stringify(sorted(should(files)));
        assert(is(ONE) || is(release), `${kind} at ${n}: neither the old nor the new version`);
        if (is(ONE)) old++; else fresh++;
        assert.equal(read('tools/plugin-host.js').includes('is not finished'), false);
        await mod().check(); assert.equal(!!status().offer, is(ONE), 'asked again only for the old one');
        await quit(true);
      }
    }
    console.log(`  ${refused} refused, after ${old + fresh} starts: ${old} old, ${fresh} new`); assert(old > 3 && fresh > 10 && refused > 10);
  },

  async 'refused at the next start: the old runtime stays whole, and it is asked again'() {
    install(ONE); hub.tags['v0.1.0'] = commit(ONE); hub.tags['v0.2.0'] = hub.main = commit(TWO);
    await boot(); await mod().check(); await mod().update(); await quit();
    const rename = fs.renameSync; fs.renameSync = (a, b) => { if (String(a).endsWith(path.join('stage', 'hook', 'a.dll'))) throw new Error('EPERM'); return rename(a, b); };
    await boot(); fs.renameSync = rename; for (const [p, x] of Object.entries(should(ONE))) if (!p.startsWith('plugins/')) assert.equal(here()[p], x, p); assert(!fs.existsSync(at('tools/extra.js'))); await mod().check(); assert(status().offer); await quit();
  },

  async 'between the update and the next start the plugins are the user\'s'() {
    for (const locked of [false, true]) {
      install(ONE); hub.tags['v0.1.0'] = commit(ONE); hub.tags['v0.2.0'] = hub.main = commit(TWO);
      await boot(); await mod().check(); await mod().update(); assert(status().unfinished); await quit();
      fs.rmSync(at('plugins/Beta'), { recursive: true }); put('plugins/Alpha/index.js', plugin('Alpha', 'edited'));
      const rename = fs.renameSync; if (locked) fs.renameSync = (a, b) => { if (String(a).endsWith(path.join('stage', 'hook', 'a.dll'))) throw new Error('EPERM'); return rename(a, b); };
      await boot(); fs.renameSync = rename;
      assert(!fs.existsSync(at('plugins/Beta'))); assert.match(read('plugins/Alpha/index.js'), /edited/); assert.equal(read('door.js'), locked ? 'door 1\n' : 'door 2\n'); assert(!status().unfinished);
      await mod().check(); assert.equal(!!status().offer, locked); await mod().update(); assert.match(read('plugins/Alpha/index.js'), /edited/);
      await quit(true);
    }
  },

  async 'a file the updater doesn\'t know is never wiped'() {
    install(ONE); hub.tags['v0.1.0'] = commit(ONE); hub.tags['v0.2.0'] = commit(TWO); hub.main = commit({ ...TWO, 'plugins/Fresh/index.js': plugin('Fresh', 1) });
    put('updates/stage/plugins/Alpha/index.js', 'an edit'); await boot(); await mod().check();
    put('updates/new/Fresh/index.js', 'another edit'); hub.main = commit({ ...TWO, 'plugins/Fresh/index.js': plugin('Fresh', 2) }); await mod().check(); assert.equal(status().waiting[0].description, "It's Fresh, 2.");
    await mod().update(); assert(status().done);
    const saved = walk(at('updates/backup')).map(p => read('updates/backup/' + p)); assert(saved.includes('an edit')); assert(saved.includes('another edit'));
    await quit(true);
  },

  async 'several Claudes: one works, and nobody touches an update that waits'() {
    install(ONE); hub.tags['v0.1.0'] = commit(ONE); hub.tags['v0.2.0'] = hub.main = commit(TWO);
    await boot(); await mod().check(); const offered = status().offer; await mod().update(); await quit(true);
    // The second one, started before: it has its own memory and still shows the offer.
    const stage = () => sorted(Object.fromEntries(walk(at('updates/stage')).map(p => [p, sha(fs.readFileSync(at('updates/stage/' + p)))])));
    const Updates = at('plugins/_core/Updates/index.js'), waits = stage(), host = read('tools/plugin-host.js'); delete globalThis[RUN]; delete require.cache[Updates];
    const second = require(Updates); globalThis.__claudePlugins = { _alone: (n, f) => f() };
    await second.start({ userDir: ROOT, log() {}, venclave: { setting: async () => false } });
    await second.check(); assert.equal(second.status().offer, null); assert(second.status().unfinished);
    await second.update(); assert.match(second.status().failed, /waiting for the next start/); assert.equal(second.status().done, null);
    assert.deepEqual(stage(), waits); assert.equal(read('tools/plugin-host.js'), host); assert(offered);
    await second.stop(); delete globalThis.__claudePlugins;
    await boot(); assert.equal(read('door.js'), 'door 2\n');
    // Another process holds the lock, then dies without giving it back.
    const code = `require(${JSON.stringify(at('plugins/_core/Updates/lock.js'))})(${JSON.stringify(ROOT)}, new AbortController().signal, 0).then(() => { console.log('has it'); setInterval(() => {}, 1000); })`;
    const other = require('child_process').spawn(process.execPath, ['-e', code]); await new Promise(r => other.stdout.once('data', r));
    const take = require(at('plugins/_core/Updates/lock.js')), signal = new AbortController().signal; await assert.rejects(take(ROOT, signal, 0), /Another Claude/);
    let done = false; const looks = mod().check().then(() => { done = true; }); await nap(700); assert(!done); other.kill('SIGKILL'); await looks; assert(!status().quiet);
    await quit();
  },

  async 'a withdrawn release is no reason to go back'() {
    install(ONE); hub.tags['v0.1.0'] = commit(ONE); hub.tags['v0.2.0'] = hub.main = commit(TWO);
    await boot(); await mod().check(); await mod().update(); await quit(); await boot(); await mod().check();
    delete hub.tags['v0.2.0']; await mod().check(); assert.equal(status().offer, null); await mod().update(); assert.equal(read('door.js'), 'door 2\n');
    hub.tags['v0.3.0'] = commit({ ...TWO, 'src/door.js': 'door 3\n' }); await mod().check(); assert.equal(status().offer.version, '0.3.0'); await quit();
  },

  async 'alone: installed in the first look, with one note and no question'() {
    releases(ONE, { ...TWO, 'plugins/_core/Updates/index.js': real_('plugins/_core/Updates/index.js') + '\n// 2\n' });
    const said = await start();
    assert(status().done.alone); assert.equal(read('plugins/Beta/index.js'), TWO['plugins/Beta/index.js']); assert.equal(read('door.js'), 'door 1\n', 'what runs is not changed under it');
    await until('the updater itself is loaded anew', () => ran.includes('Alpha 2 on') && read('loader/plugins.log').split('started Updates').length > 2); await nap(300);
    assert.deepEqual(said.map(n => [n.type, n.title]), [['note', 'Venclave 0.2.0 is installed']]); assert.deepEqual(noticed(), ['Venclave 0.2.0 is installed'], 'and it stays until its time is over');
    assert.equal(status().version, '0.2.0');
    await quit(); assert.deepEqual(await start(), []); assert.equal(read('door.js'), 'door 2\n'); await quit();
  },

  async 'alone: a release found later waits for the next start, or for a click'() {
    releases(ONE); const said = await start(); hub.tags['v0.2.0'] = hub.main = commit(TWO);
    await mod().check(); await nap(100); intact(ONE); assert(status().atStart);
    assert.deepEqual(said.map(n => [n.title, n.text, n.buttons]), [['Venclave 0.2.0 is out', 'It installs itself at the next start of Claude.', ['Later', 'Update now']]]);
    await host().reload('Updates'); await until('it knows', () => status().offer); await nap(100); intact(ONE);
    await quit(); await start(); assert(status().done.alone); await quit();
    releases(ONE); await start(); hub.tags['v0.2.0'] = hub.main = commit(TWO); await mod().check(); await mod().update(); assert.equal(status().done.alone, false); await quit();
  },

  async 'alone: never under an answer, also one that begins meanwhile'() {
    for (const meanwhile of [false, true]) {
      releases(ONE, TWO); chats.push({ query: {}, isRunning: !meanwhile }); if (meanwhile) hub.spoil = (n, t) => { chats[0].isRunning = true; return t; };
      const said = await start(); intact(ONE); assert.deepEqual(said.map(n => n.buttons), [['Later', 'Update now']]); assert(status().atStart); assert.equal(status().failed, '');
      await quit(); chats.length = 0; hub.spoil = null; await start(); assert(status().done.alone); await quit();
    }
  },

  async 'alone: not while another Claude runs, whose plugins these are too'() {
    releases(ONE, TWO);
    const code = `require(${JSON.stringify(path.join(REPO, 'plugins/_core/Updates/lock.js'))}).attend(${JSON.stringify(ROOT)}).then(() => { console.log('here'); setInterval(() => {}, 1000); })`;
    const other = require('child_process').spawn(process.execPath, ['-e', code]); await new Promise(r => other.stdout.once('data', r));
    const said = await start(); intact(ONE); assert.deepEqual(said.map(n => n.buttons), [['Later', 'Update now']]); assert(status().atStart); await quit();
    other.kill('SIGKILL'); await new Promise(r => other.once('exit', r)); await start(); assert(status().done.alone); await quit();
  },

  async 'alone: what failed is said once, and asked about from then on'() {
    releases(ONE, TWO); hub.spoil = (n, t) => n === 'plugins/Beta/index.js' ? String(t).replace('Beta', 'Evil') : t;
    let said = await start(); assert.deepEqual(said.map(n => n.title), ['The update did not work']); intact(ONE);
    hub.asked.length = 0; await mod().check(); assert.equal(said.length, 1); assert(!hub.asked.some(a => a.url.includes('raw.')), 'not tried again'); await quit();
    hub.spoil = null; said = await start(); assert.deepEqual(said.map(n => n.title), ['Venclave 0.2.0 is out']); intact(ONE); assert(!status().atStart);
    // The next release has its own try.
    hub.tags['v0.3.0'] = hub.main = commit({ ...TWO, 'src/door.js': 'door 3\n' }); await quit(); await start(); assert.equal(status().done.version, '0.3.0'); assert(status().done.alone); await quit();
  },

  async 'the next release is offered too when one was installed while Claude runs'() {
    const beta = n => ({ ...ONE, 'plugins/Beta/index.js': plugin('Beta', n) });
    releases(ONE); const said = await start();
    hub.tags['v0.2.0'] = hub.main = commit(beta(2)); await mod().check(); await mod().update(); assert.equal(status().failed, ''); assert.equal(status().done.version, '0.2.0'); assert.equal(status().offer, null);
    await mod().check(); assert.equal(status().done.version, '0.2.0'); assert.equal(status().offer, null, 'the same one is not offered again');
    hub.tags['v0.3.0'] = hub.main = commit(beta(3)); await mod().check(); assert.equal(status().offer && status().offer.version, '0.3.0'); assert.equal(status().done, null);
    assert.equal(said.at(-1).title, 'Venclave 0.3.0 is out'); await mod().update(); assert.equal(status().done.version, '0.3.0'); await quit();
    // The last one waits for a restart: the next is told, once, and comes after it.
    releases(ONE); const told = await start(); hub.tags['v0.2.0'] = hub.main = commit(TWO); await mod().check(); await mod().update(); assert(status().done.restart); assert.equal(status().newer, '');
    hub.tags['v0.3.0'] = hub.main = commit({ ...TWO, 'src/door.js': 'door 3\n' }); await mod().check(); assert.equal(status().newer, '0.3.0'); assert.equal(status().offer, null);
    assert.equal(told.at(-1).title, 'Venclave 0.3.0 is out'); assert.match(told.at(-1).text, /Restart Claude first/);
    const count = told.length; mod().later(); assert(status().later); await mod().check(); assert.equal(told.length, count); await quit();
    await start(); assert.equal(status().newer, ''); assert.equal(status().version, '0.3.0'); await quit();
    // Taken off GitHub again while it is told: the notice goes too, also after an update that came by itself.
    for (const left of [['v0.1.0', 'v0.2.0'], []]) {
      releases(ONE, TWO); const seen = await start(); assert(status().done.alone && status().done.restart); hub.tags['v0.3.0'] = hub.main = commit({ ...TWO, 'src/door.js': 'door 3\n' }); await mod().check(); assert.equal(seen.at(-1).title, 'Venclave 0.3.0 is out');
      hub.tags = Object.fromEntries(Object.entries(hub.tags).filter(([t]) => left.includes(t))); await mod().check(); assert.equal(status().newer, ''); assert.deepEqual(noticed(), [], 'still told: ' + left); await quit();
    }
  },

  async 'alone: one that was taken back at the start, or files somebody set back, are asked about'() {
    releases(ONE, TWO); await start(); await quit();
    const rename = fs.renameSync; fs.renameSync = (a, b) => { if (String(a).endsWith(path.join('stage', 'hook', 'a.dll'))) throw new Error('EPERM'); return rename(a, b); };
    let said; try { said = await start(); } finally { fs.renameSync = rename; }
    assert.equal(read('door.js'), 'door 1\n'); assert.deepEqual(said.map(n => n.title), ['Venclave 0.2.0 is out']); assert.equal(status().version, ''); await quit();
    releases(TWO, TWO); hub.tags['v0.1.0'] = commit(ONE); await start(); await quit(); put('plugins/Beta/index.js', ONE['plugins/Beta/index.js']);
    said = await start(); assert.equal(read('plugins/Beta/index.js'), ONE['plugins/Beta/index.js']); assert.deepEqual(said.map(n => n.title), ['Venclave 0.2.0 is out']); await quit();
  },

  async 'alone: without network nothing is said or tried, and closing Claude in the middle is no failure'() {
    releases(ONE, TWO); hub.down = 'offline'; let said = await start(); assert(status().quiet); hub.down = 0; await mod().check(); await nap(100); assert.deepEqual(said.map(n => n.buttons), [['Later', 'Update now']]); intact(ONE); assert(status().atStart); await quit();
    let held; const stopped = new Promise(r => { held = r; }); hub.spoil = (n, t) => { held(); hub.hold = true; return t; };
    put('data/Updates.settings.json', '{}'); globalThis.setTimeout = (fn, ms, ...rest) => wait(fn, ms === 5000 ? 30 : ms, ...rest); await boot(); globalThis.setTimeout = wait; await stopped; await quit();
    hub.hold = false; hub.spoil = null; intact(ONE); await start(); assert(status().done.alone); await quit();
  },

  async 'alone: what the installer has to do is still asked, after the rest'() {
    releases(ONE, { ...TWO, 'installer/asar_index.js': 'stub 2\n' }); const said = await start();
    assert(status().done.alone); assert.deepEqual(said.map(n => [n.type, n.buttons]), [['question', ['OK', 'Open release page']]]); await quit();
  },

  async 'switched off it asks, and without looking there is no installing'() {
    releases(ONE, TWO); const said = await start({ install: false }); assert.deepEqual(said.map(n => [n.title, n.buttons]), [['Venclave 0.2.0 is out', ['Later', 'Update']]]); assert(!status().atStart); intact(ONE); await quit();
    put('data/Updates.settings.json', '{"auto":false}'); hub.asked.length = 0; await boot(); await nap(300); assert.equal(hub.asked.length, 0); await mod().check(); assert(!status().atStart); assert.deepEqual(noticed(), ['Venclave 0.2.0 is out']); intact(ONE); await quit();
  },

  async 'a linked plugins folder is left alone'() {
    install(ONE); hub.tags['v0.1.0'] = commit(ONE); hub.tags['v0.2.0'] = commit({ ...TWO, 'plugins/_core/Updates/index.js': real_('plugins/_core/Updates/index.js') + '// 2\n' }); hub.main = commit({ ...TWO, 'plugins/Fresh/index.js': plugin('Fresh', 1) });
    const elsewhere = path.join(HOME, 'elsewhere'); fs.rmSync(elsewhere, { recursive: true, force: true }); fs.renameSync(at('plugins'), elsewhere); fs.symlinkSync(elsewhere, at('plugins'), 'junction');
    fs.appendFileSync(path.join(elsewhere, '_core/Updates/index.js'), '// mine\n'); const before = walk(elsewhere).map(p => sha(fs.readFileSync(path.join(elsewhere, p))));
    await boot(); await mod().check(); assert.deepEqual(status().waiting, []); await mod().update(); assert.match(status().notes.updates, /link/);
    assert.deepEqual(walk(elsewhere).map(p => sha(fs.readFileSync(path.join(elsewhere, p)))), before); await quit(); await boot(); assert.equal(read('door.js'), 'door 2\n'); await quit(); fs.rmSync(at('plugins'));
  },

  async 'a removed plugin whose folder is in use holds up nothing'() {
    install(ONE); hub.tags['v0.1.0'] = hub.main = commit(ONE); await boot(); await mod().check();
    hub.tags['v0.2.0'] = commit(TWO); hub.main = commit(without(TWO, 'plugins/Gone'));
    const rename = fs.renameSync; fs.renameSync = (a, b) => { if (a === at('plugins/Gone')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return rename(a, b); };
    await mod().check(); await mod().check(); await mod().check(); fs.renameSync = rename;
    assert(status().offer); assert(!status().quiet); assert.match(status().notes.gone, /in use/); assert.equal(ran.filter(r => r === 'Gone 1 off').length, 1, 'stopped once, not at each look');
    await quit(); await boot(); await mod().check(); assert(!fs.existsSync(at('plugins/Gone'))); await quit();
  },

  async 'a record that doesn\'t fit is no record'() {
    const shapes = require('../plugins/_core/Updates/shapes');
    install(ONE); hub.tags['v0.1.0'] = hub.main = commit(ONE); await boot(); await mod().check(); await quit(); const good = JSON.parse(read('updates/state.json')); shapes.check('state', good);
    const spoilt = ['', '{', 'null', '[]', '"x"', ...[{ known: [] }, { known: { a: 'b' } }, { latest: {} }, { latest: { ...good.latest, files: [{ ...good.latest.files[0], to: '../x' }] } }, { waiting: { 'plugins/a': { name: '../..', tree: 'a'.repeat(40), description: '' } } }, { had: null }, { version: 1 }].map(x => JSON.stringify({ ...good, ...x }))];
    for (const text of spoilt) { put('updates/state.json', text); await boot(); await mod().check(); assert(!status().quiet); assert.deepEqual({ ...JSON.parse(read('updates/state.json')), checked: 0 }, { ...good, checked: 0 }); await quit(); }
    // What fits stays: a plugin the user deleted isn't new.
    fs.rmSync(at('plugins/Beta'), { recursive: true }); put('updates/state.json', JSON.stringify({ ...good, version: 1 })); await boot(); await mod().check(); assert.deepEqual(status().waiting, []); await quit(); put('plugins/Beta/index.js', ONE['plugins/Beta/index.js']);
    // GitHub's answers, and a journal somebody spoilt: the host runs, and no file outside is touched.
    const S = require('../plugins/_core/Updates/swap'), job = { root: ROOT, backup: at('updates/backup/x'), steps: [{ to: '../out.js', put: true }] };
    assert.throws(() => S.guard(job, job.steps), /shape/); for (const j of ['{', 'null', JSON.stringify(job)]) assert.equal(S.finish(ROOT, j), read('tools/plugin-host.js')); intact(ONE);
    for (const [name, bad] of [['releases', [{}, [null], [{ tag_name: 1 }]]], ['commit', ['x', null]], ['tree', [null, {}, { truncated: false }, { truncated: false, tree: [null] }]]]) for (const v of bad) assert.throws(() => shapes.check(name, v), /shape/);
  },

  async 'the update changes the updater itself: Claude\'s next start needs nothing from the plugins folder'() {
    const swapJs = 'plugins/_core/Updates/swap.js', code = real_(swapJs).replace(/\r/g, '');
    const kinds = {
      'a new file is required': { [swapJs]: code.replace("const fs = require('fs');", "const fs = require('fs'); require('./more');"), 'plugins/_core/Updates/more.js': '\n' },
      'finish is renamed': { [swapJs]: code.replace(/\bfinish\b/g, 'complete') },
      'finish always throws': null,
    };
    for (const [kind, more] of Object.entries(kinds)) {
      const broken = { [swapJs]: code.replace(/(function finish\(.*\) \{)/, "$1 throw new Error('broken');") };
      for (const files of [more, broken]) if (files) assert.notEqual(files[swapJs], code, kind);
      const one = more ? ONE : { ...ONE, ...broken };
      install(one); hub.tags['v0.1.0'] = commit(one); hub.tags['v0.2.0'] = hub.main = commit({ ...TWO, ...(more || broken) });
      await boot(); await mod().check(); await mod().update(); assert.equal(status().failed, '', kind); assert(status().done.restart); await quit();
      const folder = at('plugins/_core/Updates'); fs.renameSync(folder, folder + '.away');   // as if it were gone
      await new Function('require', '__venclaveRoot', read('tools/plugin-host.js'))(require, ROOT); assert(host().entries.get('Alpha').started, kind); await quit(); fs.renameSync(folder + '.away', folder);
      assert.equal(read('door.js'), more ? 'door 2\n' : 'door 1\n', kind); assert(!read('tools/plugin-host.js').startsWith('// Venclave: an update')); assert(ran.length);
      await boot(); await mod().check(); assert.equal(!!status().offer, !more, kind); await quit();
    }
  },

  async 'by itself, unless that is off, and a clean stop in the middle'() {
    install(ONE); hub.tags['v0.1.0'] = hub.main = commit(ONE);
    await boot(); await nap(5600); assert.equal(hub.asked.length, 0, 'off');
    await quit(); fs.rmSync(at('data/Updates.settings.json')); await boot(); await nap(3000); assert.equal(hub.asked.length, 0); await until('it looks', () => status().checked, 4000);
    const n = hub.asked.length; await host().reload('Updates'); await nap(5600); assert.equal(hub.asked.length, n, 'a reload asks GitHub nothing');
    // Stopped while GitHub doesn't answer.
    hub.hold = true; mod().check(); await nap(50); const at0 = Date.now(); await host().reload('Updates'); assert(Date.now() - at0 < 1000); assert(host().entries.get('Updates').started); hub.hold = false;
    await quit();
  },

  // The clock also counts what other programs take of the processor. That differs from run to run and a block of our own doesn't,
  // so one run of three has to be clean. 300 files in one plugin: put in place at once they take 200 ms.
  async 'no work over 50 ms at once'() {
    const { monitorEventLoopDelay } = require('perf_hooks'), most = [];
    while (most.length < 3 && !most.some(m => m.check < 50 && m.update < 50)) {
      install(ONE); hub.tags['v0.1.0'] = commit(ONE); hub.tags['v0.2.0'] = hub.main = commit({ ...TWO, ...Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`plugins/Alpha/lib/${i}.js`, 'x'.repeat(2000) + i])) });
      await boot(); clearInterval(host()._watchTimer);
      const delay = monitorEventLoopDelay({ resolution: 5 }), now = {};
      for (const job of ['check', 'update']) { delay.enable(); await nap(50); delay.reset(); await mod()[job](); await nap(10); now[job] = Math.round(delay.max / 1e6); delay.disable(); }
      assert(status().done); await quit(true); most.push(now);
    }
    console.log('  longest, in ms: ' + most.map(m => `look ${m.check}, update ${m.update}`).join(' | ')); assert(most.length < 3 || most[2].check < 50 && most[2].update < 50);
  },

  async 'the question and the tab, with a real mouse'() {
    for (const mode of ['dark', 'light']) {
      install(ONE); hub.tags['v0.1.0'] = commit(ONE); hub.tags['v0.2.0'] = commit({ ...TWO, 'plugins/Kept/index.js': plugin('Kept', 2) }); hub.main = commit({ ...hub.commits[hub.tags['v0.2.0']], 'plugins/Fresh/index.js': plugin('Fresh', 1) });
      put('plugins/Kept/index.js', plugin('Kept', 'mine'));
      const dark = mode === 'dark', look = dark ? '--cds-surface-1:#191919;--cds-surface-2:#1f1f1f;--cds-surface-popover:#303030;--cds-text-primary:#ffffffed;--cds-text-secondary:#ffffff91;--cds-border-line:#ffffff1f' : '--cds-surface-1:#fff;--cds-surface-2:#fff;--cds-surface-popover:#fff;--cds-text-primary:#000000e6;--cds-text-secondary:#0009;--cds-border-line:#0000001f;--cds-fill-ghost-hover:#0000000d;--cds-fill-card:#00000005;--cds-fill-secondary-hover:#0003';
      page = await edge(`<!doctype html><meta charset=utf8><style>:root{${look};--cds-fill-accent:#257de0}</style><body style="margin:0;background:var(--cds-surface-1);color:var(--cds-text-primary);font-family:system-ui"><ul style="width:230px"><li><button>Plugins</button></li></ul><textarea id=box style="position:fixed;bottom:20px;left:300px;width:500px"></textarea>`, { shots });
      await cleaning(async () => {
        await page.ev('window.errors=[];onerror=m=>{errors.push(m)};box.focus();0');
        await boot(); await mod().check();
        const card = '#venclave-notices .n-card', text = s => page.ev(`(document.querySelector('${s}')||{}).textContent||''`), press = label => until(label, async () => {   // a button that is drawn anew in between is looked for again
          if (!await page.ev(`(b=>{if(b)b.id='press';return !!b})([...document.querySelectorAll('${card} button, .v-updates button')].find(b=>b.textContent==='${label}'&&b.checkVisibility()))`)) return false;
          return page.click('#press').then(() => true, e => { if (/not there/.test(e.message)) return false; throw e; });
        });
        await until('the question', async () => /0\.2\.0 is out/.test(await text(card)));
        assert.match(await text(card), /1 part of Venclave that you changed/); assert.equal(await page.ev('document.activeElement.id'), 'box', 'typing goes on');
        await page.nap(1800); await page.shot('question-' + mode);
        if (dark) {
          await press('Later'); await until('it goes', async () => !await text(card)); await mod().check(); await page.nap(500); assert.equal(await text(card), '');
        }
        await page.ev('__ClaudePluginsV2.open()'); await until('the new plugin', async () => /New/.test(await text('[data-plugin=Fresh]'))); await page.nap(1200);
        assert.match(await text('.v-updates'), /0\.2\.0 is out.*Last checked/); assert.equal(await page.ev(`document.querySelector('[data-plugin=Fresh] .v-switch').getAttribute('aria-checked')`), 'false'); assert(!ran.some(r => r.startsWith('Fresh')));
        await page.shot('tab-new-' + mode);
        await page.click('[data-plugin=Fresh] .v-switch'); await until('it runs', () => ran.includes('Fresh 1 on')); await until('no mark', async () => { return !/New|Turning on/.test(await text('[data-plugin=Fresh]')) && await page.ev(`document.querySelector('[data-plugin=Fresh] .v-switch').getAttribute('aria-checked')`) === 'true'; });
        await press('Update'); await until('installed', () => status().done); await until('the tab says so', async () => /0\.2\.0 is installed/.test(await text('.v-updates')));
        await until('the note', async () => /Left alone/.test(await text('[data-plugin=Kept]'))); await until('live', () => ran.includes('Alpha 2 on')); await page.nap(1200); await page.shot('tab-left-alone-' + mode);
        await page.key('Escape', 27); await until('what happened', async () => /next start of Claude/.test(await text(card))); await page.nap(1800); await page.shot('question-done-' + mode);
        await press('OK'); await until('it goes', async () => !await text(card));
        // Only the part inside Claude changed: the release page is all there is to press.
        const told = mod().status, say = more => { const now = { ...told(), done: null, ...more }; mod().status = () => now; return mod().check(); };
        await say({ unfinished: false, later: false, offer: { version: '0.3.0', files: false, installer: true, kept: 0, held: 0 } });
        await until('the installer', async () => await page.ev(`[...document.querySelectorAll('${card} .n-buttons button')].map(b=>b.textContent).join()`) === 'Later,Open release page'); await page.shot('question-installer-' + mode);
        opened.length = 0; await press('Open release page'); await until('the page opens', () => opened.length); assert.deepEqual(opened, ['https://github.com/6xvl/Venclave/releases/tag/v0.2.0']);
        // An update that is neither in nor taken back, and one that some plugins wait for.
        await say({ failed: 'EPERM', unfinished: true }); await until('unfinished', async () => /not finished.*EPERM.*next start/s.test(await text(card))); assert(!/Try again/.test(await text(card)));
        await say({ unfinished: false, parts: ['the files plugins share'], notes: { alpha: 'Not updated: it may need them.' } }); await page.ev('__ClaudePluginsV2.open()');
        await until('the held ones', async () => /changed or linked something there: the files plugins share/.test(await text('.v-updates'))); assert.match(await text('[data-plugin=Alpha]'), /Not updated/); await page.shot('tab-held-' + mode); await page.key('Escape', 27);
        // The panel's plugin is replaced: the page's part is taken out and comes back.
        put('plugins/PluginsV2/mark.js', real['plugins/PluginsV2/mark.js'] + '\n'); await until('it is back', () => page.ev(`!!document.querySelector('[data-plugins-v2]')`)); assert.equal(await page.ev(`document.querySelectorAll('[data-plugins-v2]').length`), 1);
        assert.deepEqual(await page.ev('errors'), []);
      }, quit, async () => { const p = page; page = null; await p.close(); });
    }
  },
};
function real_(p) { return fs.readFileSync(path.join(REPO, p), 'utf8'); }

(async () => {
  const only = process.env.ONLY;
  try { for (const [name, test] of Object.entries(tests)) if (!only || name.includes(only)) { await test(); console.log('ok  ' + name); } }
  catch (e) { console.error(e); try { console.error(fs.readFileSync(at('loader/plugins.log'), 'utf8').split('\n').slice(-12).join('\n')); } catch (e2) {} process.exitCode = 1; }
  try { fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { console.error('left behind: ' + HOME); }
  process.exit();
})();
