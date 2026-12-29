const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');
const { setTimeout: wait } = require('node:timers/promises');
const Module = require('node:module');

const repo = path.join(__dirname, '..');
const base = fs.mkdtempSync(path.join(__dirname, '.control-'));
const root = path.join(base, 'Venclave'), dir = path.join(root, 'plugins');
const at = (...p) => path.join(root, ...p);
const copy = f => fs.cpSync(path.join(repo, 'plugins', f), path.join(dir, f), { recursive: true });
const put = (name, source) => {
  const folder = path.join(dir, name);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'index.js'), `module.exports = { start() {}, ...(${source}) }`);
};
const read = (...p) => JSON.parse(fs.readFileSync(at(...p), 'utf8'));
const page = Object.assign(new EventEmitter(), { getURL: () => 'https://claude.ai/chat/test', isDestroyed: () => page.dead, executeJavaScript: async () => null });
class Port { postMessage(x) { return x; } close() {} }
const electron = { app: new EventEmitter(), webContents: { getAllWebContents: () => [page] }, MessageChannelMain: class { port1 = new Port(); port2 = new Port(); } };
const load = Module._load, timer = global.setTimeout;
let host, timeout, unwatch;
const managerKey = path.join(base, 'stand-in-manager.js');
const added = [];
Module._cache[managerKey] = { exports: { claudeCodeSessionManager: { sessions: new Map([['open', {
  backend: { kind: 'local' }, query: { async reloadPlugins(args) { added.push(...args.addPlugins.map(p => p.path)); } },
}]]) } } };

async function main() {
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.join(repo, 'src/tools'), at('tools'), { recursive: true });
  fs.writeFileSync(at('developer.json'), JSON.stringify({ source: root }));
  for (const f of ['_api.js', '_core/Control', '_core/Introduce', '_core/Notices', '_core/Themes', '_core/bridge.js', '_core/plugin-actions.js', '_core/engines.js', '_core/chats.js', '_core/recall.js', '_core/motion.js', '_core/icons.js', 'PluginsV2/mark.js']) copy(f);
  put('Sample', `{ description: 'One line\u005cnSecond line', settings: {
    flag: { type: 'switch', public: true }, apiKey: { type: 'text', default: 'do-not-return-this' },
    colour: { type: 'color', public: true }, mode: { type: 'choice', public: true, options: ['Quiet', 'Loud'] },
    budget: { type: 'number', paid: true, public: true, min: 0, max: 3 },
    interval: { type: 'number', paid: true, public: true, default: 60 },
  } }`);
  for (const name of ['ClaudeCodePrivacy', 'Providers', 'SmartRouter', 'Bots']) put(name, `{ defaultEnabled: true, settings: { flag: { type: 'switch', public: true }, ui: { type: 'choice', options: ['Balanced', 'Claude — clearly'] } } }`);
  put('Redactor', `{ defaultEnabled: true, settings: {
    cloudSync: { type: 'switch', public: true },
    unlockPin: { type: 'number', label: 'Unlock PIN', default: 923481 },
  } }`);
  put('SmoothSidebar', '{ defaultEnabled: true }');
  put('ChatSleep', `{ defaultEnabled: true, settings: { minutes: { type: 'number', min: 1, max: 15, default: 2 }, other: { type: 'text', default: 'not named in the table' } } }`);
  put('Broken', `{ start() { throw Error('broken'); } }`);
  process.env.APPDATA = base;
  Module._load = (name, ...args) => name === 'electron' ? electron : load(name, ...args);
  const src = fs.readFileSync(path.join(repo, 'src/tools/plugin-host.js'), 'utf8');
  await new Function('require', '__venclaveRoot', src)(require, root);
  host = globalThis.__claudePlugins;
  assert(host.status('Control').started, host.status('Control').error);
  const tell = at('data', 'Introduce', 'tell.txt');
  for (let i = 0; i < 100 && (!fs.existsSync(tell) || !fs.readFileSync(tell, 'utf8').includes('Use the venclave tool')); i++) await wait(10);
  assert.match(fs.readFileSync(tell, 'utf8'), /Use the venclave tool/);
  const spawned = new Port().postMessage({ type: 'spawn', command: 'claude-code/bin/claude.exe', args: ['stream-json'] });
  const folder = at('data', 'Control');
  assert(spawned.args.includes(folder));
  assert(added.includes(folder), 'already-open engine receives Control live');
  const { register } = await import(pathToFileURL(path.join(folder, 'hooks/control.ts')).href);
  const name = 'mcp__control__venclave';
  async function engine(live) {
    const handlers = {};
    const $ = {
      plugin: { root: folder }, fs: { read: f => fs.promises.readFile(f, 'utf8') },
      tool: { register(spec) { assert.equal(spec.name, 'venclave'); assert.equal(spec.isReadOnly, false); return { tool: name }; } },
      http: { async fetch(url, opts) { const res = await fetch(url, opts); return { ok: res.ok, text: await res.text() }; } },
    };
    register((event, match, fn) => { handlers[event] = fn || match; });
    await handlers[live ? 'prompt.context' : 'session.start']($, {}, x => x);
    return async (op, args) => (await handlers['tool.run']($, { tool: name, do: op, ...args }, () => assert.fail('tool not handled'))).result;
  }
  {   // Refused at once, then asked again by two hooks together: the tool is there, and registered once.
    const { register } = await import(pathToFileURL(path.join(folder, 'hooks/control.ts')).href + '?again'), handlers = {};
    let tries = 0; const $ = { tool: { register() { if (!tries++) throw Error('not yet'); return { tool: name }; } } };
    register((event, match, fn) => { handlers[event] = fn || match; });
    await handlers['session.start']($, {}, x => x); assert.equal(tries, 1);
    await Promise.all([handlers['prompt.context']($, {}, x => x), handlers['prompt.context']($, {}, x => x)]); assert.equal(tries, 2);
    await handlers['prompt.context']($, {}, x => x); assert.equal(tries, 2);
  }
  const call = await engine(false), other = await engine(true), queue = require(path.join(dir, '_core/Notices/queue'));
  const shown = () => queue.visible().find(n => n.title === 'Venclave change requested by chat');
  async function question(pending, text, button) {
    const found = await Promise.race([pending.then(() => null), (async () => {
      for (let i = 0; i < 100; i++, await wait(5)) { const notice = shown(); if (notice) return notice; }
      return null;
    })()]);
    assert(found, 'a protected change must ask before it runs');
    assert.equal(found.type, 'question');
    assert.equal(found.text, text);
    assert.deepEqual(found.buttons, ['Allow', 'Not now']);
    if (button) queue.answer(found.id, button);
    return pending;
  }
  global.setTimeout = (fn, ms, ...args) => ms === 60000 && timeout ? (timeout = ms, timer(fn, 40, ...args)) : timer(fn, ms, ...args);
  const listed = JSON.parse(await call('list'));
  assert.equal(listed.plugins.find(p => p.name === 'Sample').description, 'One line Second line');
  assert.deepEqual(listed.themes, { light: 'claude', dark: 'claude' });
  const settings = JSON.parse(await call('show', { plugin: 'sAmPlE' })).settings;
  assert.deepEqual(settings.map(s => s.key), ['flag', 'apiKey', 'colour', 'mode', 'budget', 'interval']);
  assert(!JSON.stringify(settings).includes('do-not-return-this'));
  assert.match(await call('set', { plugin: 'Sample', setting: 'apiKey', value: 'anything' }), /Change this in the panel/);
  assert.equal(await call('show', { plugin: 'Sampel' }), 'There is no plugin with that name; use list.');
  assert.match(await call('set', { plugin: 'Sample', setting: 'budget', value: '2' }), /Invalid value/);
  assert.match(await call('set', { plugin: 'Sample', setting: 'mode', value: 'not an option' }), /Invalid value/);
  assert.match(await call('off', { plugin: 'Control' }), /cannot be changed/);
  assert.match(await call('on'), /Invalid/);
  const redact = (op, setting, value) => call(op, { plugin: 'Redactor', ...(setting ? { setting, value } : {}) });
  assert.match(await question(redact('off'), 'Turn off Redactor?', 'Not now'), /Not now/);
  assert(host.status('Redactor').started);
  assert.match(await question(redact('set', 'cloudSync', true), 'Set Redactor.cloudSync to true?', 'Not now'), /Not now/);
  assert.match(await question(call('set', { plugin: 'Sample', setting: 'interval', value: 10 }), 'Set Sample.interval to 10?', 'Not now'), /Not now/);
  assert.equal(host.status('Sample').settings.find(s => s.key === 'interval').value, 60);
  const pin = JSON.parse(await redact('show')).settings.find(s => s.key === 'unlockPin');
  assert.deepEqual(pin, { key: 'unlockPin', label: 'Unlock PIN', note: 'Change this in the panel.' });
  assert.equal(await redact('set', 'unlockPin', 1234), 'Change this in the panel.');
  assert.equal(host.status('Redactor').settings.find(s => s.key === 'unlockPin').value, 923481);
  async function stale(change) {
    const pending = redact('set', 'cloudSync', true);
    const checked = question(pending, 'Set Redactor.cloudSync to true?');
    for (let i = 0; i < 100 && !shown(); i++) await wait(5);
    assert(shown());
    await change();
    queue.answer(shown().id, 'Allow');
    assert.match(await checked, /plugin changed while waiting/);
    assert.equal(host.status('Redactor').settings.find(s => s.key === 'cloudSync').value, false);
  }
  await stale(() => host.reload('Redactor'));
  await stale(() => fs.appendFileSync(path.join(dir, 'Redactor', 'index.js'), '\n'));
  assert.equal(await call('off', { plugin: 'SmoothSidebar' }), 'Saved.');
  assert.equal(await call('on', { plugin: 'SmoothSidebar' }), 'Saved.');
  // What the table names: free, or shown and changed after a click. The rest of the same plugin stays closed.
  assert.equal(await call('set', { plugin: 'ChatSleep', setting: 'minutes', value: 5 }), 'Saved.');
  assert.equal(host.status('ChatSleep').settings.find(s => s.key === 'minutes').value, 5);
  assert.match(await call('set', { plugin: 'ChatSleep', setting: 'other', value: 'x' }), /in the panel/);
  assert(!(await call('show', { plugin: 'ChatSleep' })).includes('not named in the table'));
  assert.deepEqual(JSON.parse(await call('show', { plugin: 'SmartRouter' })).settings.find(s => s.key === 'ui').options, ['Balanced', 'Claude — clearly']);
  assert.equal(await question(call('set', { plugin: 'SmartRouter', setting: 'ui', value: 'Claude — clearly' }), 'Set SmartRouter.ui to "Claude — clearly"?', 'Allow'), 'Saved.');
  // The table names only settings that exist.
  const { known } = require(path.join(repo, 'plugins/_core/Control/policy'));
  for (const [plugin, { settings = [], asked = [] }] of Object.entries(known)) {
    const folder = path.join(repo, 'plugins', plugin);
    if (!fs.existsSync(folder)) continue;   // Bots, until it is here
    const text = ['plugin.json', 'index.js'].filter(f => fs.existsSync(path.join(folder, f))).map(f => fs.readFileSync(path.join(folder, f), 'utf8')).join();
    for (const key of settings) assert(new RegExp(`\\b${key}"?: *\\{`).test(text), `${plugin}.${key}`);
  }
  const on = () => call('on', { plugin: 'sample' });
  const pending = on();
  const checked = question(pending, 'Turn on Sample?', 'Not now');
  assert.match(await checked, /Not now/);
  assert.equal(host.status('Sample').enabled, false);
  assert.match(await question(on(), 'Turn on Sample?', 'closed'), /closed/);
  timeout = true;
  assert.match(await question(on(), 'Turn on Sample?'), /timed out/);
  assert.equal(timeout, 60000);
  timeout = false;
  assert.equal(shown(), undefined);
  page.dead = true;
  assert.match(await on(), /no Claude window/);
  page.dead = false;
  const reloaded = on();
  const withReload = question(reloaded, 'Turn on Sample?');
  for (let i = 0; i < 100 && !shown(); i++) await wait(5);
  assert.match(await other('theme', { id: 'iris', mode: 'both' }), /pending/);
  await host.reload('Control');
  assert.match(await withReload, /reloaded/);
  assert.equal(host.status('Sample').enabled, false);
  unwatch = require(path.join(dir, '_core/plugin-actions')).watch(() => changes++);
  let changes = 0;
  assert.equal(await question(on(), 'Turn on Sample?', 'Allow'), 'Saved.');
  assert(host.status('Sample').started && read('plugins.json').Sample);
  assert.equal(changes, 1);
  assert.equal(await question(call('off', { plugin: 'SAMPLE' }), 'Turn off Sample?', 'Allow'), 'Saved.');
  assert(!host.status('Sample').started && read('plugins.json').Sample === false);
  assert.equal(await question(on(), 'Turn on Sample?', 'Allow'), 'Saved.');
  assert.equal(await question(call('set', { plugin: 'Sample', setting: 'MODE', value: 'loud' }), 'Set Sample.mode to "Loud"?', 'Allow'), 'Saved.');
  assert.equal(read('data', 'Sample.settings.json').mode, 'Loud');
  assert.equal(await question(call('set', { plugin: 'Sample', setting: 'budget', value: 2 }), 'Set Sample.budget to 2?', 'Allow'), 'Saved.');
  assert.equal(await question(call('set', { plugin: 'Sample', setting: 'budget', value: 1 }), 'Set Sample.budget to 1?', 'Allow'), 'Saved.');
  assert.equal(await question(call('set', { plugin: 'ClaudeCodePrivacy', setting: 'flag', value: true }), 'Set ClaudeCodePrivacy.flag to true?', 'Allow'), 'Saved.');
  assert.equal(await question(call('off', { plugin: 'ClaudeCodePrivacy' }), 'Turn off ClaudeCodePrivacy?', 'Allow'), 'Saved.');
  for (const plugin of ['Providers', 'SmartRouter', 'Bots']) {
    assert.equal(await question(call('set', { plugin, setting: 'flag', value: true }), `Set ${plugin}.flag to true?`, 'Allow'), 'Saved.');
    assert.equal(await question(call('off', { plugin }), `Turn off ${plugin}?`, 'Allow'), 'Saved.');
    assert.equal(await question(call('on', { plugin }), `Turn on ${plugin}?`, 'Allow'), 'Saved.');
  }
  assert.match(await question(call('on', { plugin: 'Broken' }), 'Turn on Broken?', 'Allow'), /has an error/);
  assert(JSON.parse(await call('list')).plugins.find(p => p.name === 'Broken').error);
  assert(JSON.parse(await call('themes')).some(t => t.id === 'iris'));
  assert.match(await call('theme', { id: 'bogus', mode: 'both' }), /Unknown theme/);
  assert.match(await call('theme', { id: 'iris', mode: 'bogus' }), /Mode must/);
  for (const [id, mode, light, dark] of [['IRIS', 'both', 'iris', 'iris'], ['mono', 'light', 'mono', 'iris'], ['halo', 'dark', 'mono', 'halo']]) {
    assert.match(await call('theme', { id, mode }), /saved/);
    assert.deepEqual(read('data', 'Themes.settings.json'), { light, dark });
    assert.deepEqual(JSON.parse(await call('list')).themes, { light, dark });
  }
  assert.deepEqual(JSON.parse(await call('version')), { installed: null, newestKnown: null, next: 'The updater is off.' });
  fs.writeFileSync(at('config.json'), JSON.stringify({ version: '1.2.3' }));
  assert.deepEqual(JSON.parse(await call('version')), { installed: '1.2.3', newestKnown: null, next: 'The updater is off.' });
  let update = { version: '1.0.0', latest: '1.1.0', offer: { version: '1.1.0', files: true } }, checks = 0, installs = 0;
  const entry = { started: true, module: {
    status: () => update,
    async check() { checks++; },
    async update() {
      installs++;
      update = { version: '1.1.0', latest: '1.1.0', done: { restart: true, installer: true } };
    },
  } };
  host.entries.set('Updates', entry);
  try {
    assert.deepEqual(JSON.parse(await call('version')), { installed: '1.0.0', newestKnown: '1.1.0', next: 'Install the offered Venclave update.' });
    assert.match(await question(call('update'), 'Install Venclave 1.1.0?', 'Not now'), /Not now/);
    assert.equal(installs, 0);
    assert.match(await question(call('update'), 'Install Venclave 1.1.0?', 'Allow'), /installer.*restart Claude/);
    assert.equal(installs, 1);
    assert.equal(checks, 2);
    assert.match(JSON.parse(await call('version')).next, /installer.*restart Claude/);
    update = { version: '1.1.0', latest: '1.2.0', offer: { version: '1.2.0', installer: true, files: false } };
    assert.match(await call('update'), /installer yourself/);
    assert.equal(installs, 1);
  } finally { host.entries.delete('Updates'); }
  console.log('Control: all commands, approval paths, live engine, persistence, failures and themes passed');
}

main().catch(e => { console.error(e); process.exitCode = 1; }).finally(async () => {
  global.setTimeout = timer;
  unwatch?.();
  if (host) {
    clearInterval(host._watchTimer);
    await Promise.all([...host.entries.keys()].map(name => host._end(name)));
  }
  Module._load = load;
  delete Module._cache[managerKey];
  fs.rmSync(base, { recursive: true, force: true });
});
