const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { setTimeout: wait } = require('node:timers/promises');
const plugin = require('../plugins/_core/Introduce');

(async () => {
  const root = fs.mkdtempSync(path.join(__dirname, '.introduce-'));
  const source = path.join(__dirname, '../plugins/_core/Introduce');
  const pluginDir = path.join(root, 'Introduce');
  const folder = path.join(root, 'data', 'Introduce');
  const file = path.join(folder, 'tell.txt');
  const read = () => fs.readFileSync(file, 'utf8');
  const catalog = new Map(), entries = new Map(), logs = [];
  const add = (name, note, started = true, error = null) => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    if (note !== null) fs.writeFileSync(path.join(dir, 'tell.md'), note);
    catalog.set(name, { file: path.join(dir, 'index.js') });
    entries.set(name, { started, error });
  };
  const Port = class { postMessage(message) { return message; } close() {} };
  let setting;
  const ctx = {
    userDir: root, pluginDir, log: message => logs.push(message),
    modules: { app: { exports: { claudeCodeSessionManager: { sessions: new Map(), applyModelByRestart() {} } } } },
    electron: { MessageChannelMain: class { port1 = new Port(); port2 = new Port(); } },
    venclave: { setting: async () => setting },
  };
  let scans = 0;
  globalThis.__claudePlugins = { entries, _catalog: () => { scans++; return catalog; } };
  try {
    fs.cpSync(source, pluginDir, { recursive: true });
    add('ZOn', 'Last');
    add('AOn', 'First');
    add('Off', 'Off feature', false);
    add('Failed', 'Failed feature', true, 'error');
    add('Missing', null);
    add('Oversized', 'x'.repeat(701));
    const parts = Array.from({ length: 6 }, (_, i) => String(i).repeat(700));
    parts.forEach((note, i) => add(`Long${i}`, note));
    const snapshot = () => [...catalog.values(), { file: path.join(pluginDir, 'index.js') }].map(({ file }) => {
      const dir = path.dirname(file);
      return fs.readdirSync(dir, { recursive: true }).sort().map(name => {
        const item = path.join(dir, name);
        return [name, fs.statSync(item).mtimeMs, fs.statSync(item).isFile() ? fs.readFileSync(item, 'utf8') : null];
      });
    });
    const before = snapshot();
    await plugin.start(ctx);
    const spawn = { type: 'spawn', command: 'claude-code/bin/claude.exe', args: ['stream-json'] };
    assert.deepEqual(new Port().postMessage(spawn).args, ['stream-json', '--plugin-dir', folder]);
    const text = read();
    assert(text.startsWith('This Claude app has Venclave,'));
    const [intro, ...notes] = text.split('\n\n');
    assert.deepEqual(notes, ['First', ...parts.slice(0, 5), 'Last']);
    assert(text.length <= 4000 && text.length + 702 > 4000);
    assert.deepEqual(logs, ['Long5: tell.md does not fit', 'Oversized: tell.md does not fit']);
    fs.utimesSync(file, 1000, 1000);
    const stamp = fs.statSync(file).mtimeMs;
    await wait(2100);
    assert.equal(fs.statSync(file).mtimeMs, stamp, 'unchanged text is not rewritten');
    assert.equal(scans, 1, 'unchanged running plugins are not rescanned');
    const { register } = await import(pathToFileURL(path.join(folder, 'hooks/introduce.ts')).href);
    const event = { blocks: [{ name: 'Other', text: 'Keep this' }] };
    const session = () => {
      const handlers = {};
      register((name, handler) => { handlers[name] = handler; return { catch() {} }; });
      let reads = 0;
      const $ = { plugin: { root: folder }, fs: { read: async name => { reads++; return fs.readFileSync(name, 'utf8'); } } };
      return { start: () => handlers['session.start']($, {}, e => e), prompt: (e = event) => handlers['prompt.context']($, e, e => e), reads: () => reads };
    };
    const existing = session();
    assert.equal(await existing.prompt(), event, 'an engine already running keeps its old context');
    assert.equal(existing.reads(), 0);
    const first = session();
    await first.start();
    assert.equal(first.reads(), 0, 'waits until the first prompt');
    entries.get('Off').started = true;
    entries.get('AOn').started = false;
    for (let i = 0; i < 30 && read() === text; i++) await wait(100);
    const changed = [intro, ...parts.slice(0, 5), 'Off feature', 'Last'].join('\n\n');
    assert.equal(read(), changed);
    const prompt = await first.prompt();
    assert.deepEqual(prompt.blocks, [...event.blocks, { name: 'Venclave', text: changed }]);
    assert.equal(await first.prompt(prompt), prompt, 'does not add a duplicate');
    plugin.stop();
    assert.equal(read(), '');
    assert.deepEqual(await first.prompt(), prompt);
    assert.equal(first.reads(), 1);
    const empty = session();
    await empty.start();
    assert.equal(await empty.prompt(), event);
    fs.unlinkSync(file);
    const missing = session();
    await missing.start();
    assert.equal(await missing.prompt(), event);
    fs.writeFileSync(file, text);
    assert.equal(await missing.prompt(), event);
    assert.equal(missing.reads(), 1);
    setting = false;
    await plugin.start(ctx);
    assert.equal(new Port().postMessage(spawn), spawn);
    assert.equal(read(), '');
    assert.deepEqual(snapshot(), before, 'plugin folders are untouched');
    assert.equal(scans, 2);
    console.log('introducetest passed');
  } finally {
    plugin.stop();
    delete globalThis.__claudePlugins;
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
