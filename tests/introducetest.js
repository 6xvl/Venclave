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
  const stateFile = path.join(folder, 'state.json');
  const chats = path.join(root, 'data', 'IntroduceChats');
  const read = () => fs.readFileSync(file, 'utf8');
  const catalog = new Map(), entries = new Map(), logs = [];
  const add = (name, note, enabled = true, error = null, core = false, description = 'Does one thing. Does another.') => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    if (note !== null) fs.writeFileSync(path.join(dir, 'tell.md'), note);
    catalog.set(name, { file: path.join(dir, 'index.js'), core });
    entries.set(name, { name, enabled, started: enabled, error, description });
  };
  const Port = class { postMessage(message) { return message; } close() {} };
  const ctx = {
    userDir: root, pluginDir, log: message => logs.push(message),
    modules: { app: { exports: { claudeCodeSessionManager: { sessions: new Map(), applyModelByRestart() {} } } } },
    electron: { MessageChannelMain: class { port1 = new Port(); port2 = new Port(); } },
  };
  let scans = 0, revision = 0;
  globalThis.__claudePlugins = { entries, _stateSignature: () => revision, list: () => [...entries.values()], _catalog: () => { scans++; return catalog; } };
  try {
    fs.cpSync(source, pluginDir, { recursive: true });
    add('ZOn', 'Last');
    add('AOn', 'First');
    add('Off', 'Off feature', false, null, false, 'Does\n one\x00thing. Does another.');
    add('Core', null, true, null, true);
    add('Wordy', null, false, null, false, 'w'.repeat(150));
    fs.mkdirSync(chats, { recursive: true });
    for (let i = 0; i <= 300; i++) {
      const at = path.join(chats, `old-${i}.json`);
      fs.writeFileSync(at, '{}');
      fs.utimesSync(at, i + 1000, i + 1000);
    }
    add('Failed', 'Failed feature', true, 'error');
    add('Missing', null);
    add('Oversized', 'x'.repeat(1201));
    const parts = Array.from({ length: 9 }, (_, i) => String(i).repeat(900));
    parts.forEach((note, i) => add(`Long${i}`, note));
    let label = 'Crews: helpers that hand work on';
    const crews = value => [{ key: 'crews', type: 'switch', label, value }, { key: 'sounds', type: 'switch', label: 'Sounds', value: true }];
    add('SmoothSidebar', null);
    add('Bots', 'About bots');
    entries.get('Bots').settings = crews(false);
    fs.writeFileSync(path.join(root, 'Bots', 'tell.crews.md'), 'How a crew works');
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
    assert(text.startsWith('This Claude app has Venclave CC (Venclave for short),'));
    assert(text.includes('## AOn (on)\nFirst'));
    assert(text.includes('Also on: Missing, Sliding sidebar.'));
    assert(text.includes('- Bots > Crews: helpers that hand work on')); assert(!/How a crew works|Sounds/.test(text));
    assert(text.includes('- Off: Does one thing.'));
    assert(text.includes('- Failed (on, but it did not start): Does one thing.'));
    assert(text.includes('- Wordy: ' + 'w'.repeat(120) + '\n') || text.endsWith('- Wordy: ' + 'w'.repeat(120)));
    assert(!/Core|Off feature|Failed feature|Does another/.test(text));
    assert(text.length <= 7000);
    assert(logs.includes('Oversized: tell.md does not fit'));
    assert(logs.some(line => /^Long\d:/.test(line)), 'how-tos yield to the off list');
    assert.equal(fs.readdirSync(chats).length, 300);
    assert(!fs.existsSync(path.join(chats, 'old-0.json')));
    fs.utimesSync(file, 1000, 1000);
    const stamp = fs.statSync(file).mtimeMs;
    await wait(650);
    assert.equal(fs.statSync(file).mtimeMs, stamp, 'unchanged text is not rewritten');
    assert.equal(scans, 1, 'unchanged running plugins are not rescanned');
    const { register } = await import(pathToFileURL(path.join(folder, 'hooks/introduce.ts')).href);
    const event = { blocks: [{ name: 'Other', text: 'Keep this' }] };
    let slow = false;
    const session = () => {
      const handlers = {};
      register((name, handler) => { handlers[name] = handler; return { catch() {} }; });
      let reads = 0;
      const $ = { plugin: { root: folder }, session: { id: async () => 'chat-1' }, fs: {
        read: async name => {
          reads++;
          const value = fs.readFileSync(name, 'utf8');
          if (slow && name.includes('IntroduceChats')) await wait(reads * 40);
          return value;
        },
        write: async (name, text) => fs.writeFileSync(name, text),
      } };
      const submit = (e = { text: 'Hello' }, next = value => value) => handlers['prompt.submit']($, e, next);
      return { submit, start: () => handlers['session.start']($, {}, e => e), prompt: (e = event) => handlers['prompt.context']($, e, e => e), reads: () => reads };
    };
    const existing = session();
    assert.equal(await existing.prompt(), event, 'an engine already running keeps its old context');
    assert.equal(existing.reads(), 0);
    const first = session();
    await first.start();
    assert.equal(first.reads(), 0, 'waits until the first prompt');
    const prompt = await first.prompt();
    assert.deepEqual(prompt.blocks, [...event.blocks, { name: 'Venclave', text }]);
    assert.equal(await first.prompt(prompt), prompt, 'does not add a duplicate');
    const turn = { text: 'Hello', context: ['Other'] };
    assert.equal(await first.submit(turn), turn);
    const toggle = async enabled => {
      entries.get('Off').enabled = enabled;
      const scan = scans;
      revision++;
      for (let i = 0; i < 30 && scans === scan; i++) await wait(100);
      assert(scans > scan);
    };
    const switchCrews = async value => {   // the host starts the plugin anew, nothing else shows it
      entries.set('Bots', { ...entries.get('Bots'), settings: crews(value) });
      const scan = scans; for (let i = 0; i < 30 && scans === scan; i++) await wait(100);
    };
    await switchCrews(true);
    assert(read().includes('\n\n### Bots > Crews (on)\nHow a crew works'));
    assert.deepEqual((await first.submit(turn)).context, ['Other', 'Venclave: Bots > Crews was turned on.\nHow a crew works']);
    label = 'Teams: another name'; await switchCrews(true);
    assert.equal(await first.submit(turn), turn, 'a new label is not a new state');
    label = 'Crews: helpers that hand work on'; await switchCrews(false);
    assert.deepEqual((await first.submit(turn)).context, ['Other', 'Venclave: Bots > Crews was turned off.\n- Bots > Crews: helpers that hand work on']);
    await switchCrews(true); await first.submit(turn);
    entries.get('Bots').enabled = false; revision++; await wait(600);
    assert.deepEqual((await first.submit(turn)).context, ['Other', 'Venclave: Bots was turned off.\n- Bots: Does one thing.'], 'its parts go with it');
    await toggle(true);
    const slash = { ...turn, command: {} };
    assert.equal(await first.submit(slash), slash);
    let calls = 0;
    assert.deepEqual(await first.submit(turn, e => {
      calls++;
      assert.deepEqual(e.context, ['Other', 'Venclave: Off was turned on.\nOff feature']);
      return { drop: 'not sent' };
    }), { drop: 'not sent' });
    assert.equal(calls, 1);
    assert.deepEqual((await first.submit(turn, e => ({ ...e, drop: undefined }))).context, ['Other', 'Venclave: Off was turned on.\nOff feature']);
    assert.equal(await first.submit(turn), turn);
    assert.deepEqual(await first.prompt(), prompt, 'initial context is frozen');
    await toggle(false);
    const restarted = session();
    assert.deepEqual((await restarted.submit(turn)).context, ['Other', 'Venclave: Off was turned off.\n- Off: Does one thing.']);
    await toggle(true);
    await toggle(false);
    assert.equal(await restarted.submit(turn), turn);
    entries.set('AOn', { ...entries.get('AOn'), started: false });
    revision++;
    await wait(350);
    assert.equal(await restarted.submit(turn), turn);
    await toggle(true);
    const saved = fs.readFileSync(stateFile, 'utf8'), chatFile = path.join(chats, 'chat-1.json'), told = fs.readFileSync(chatFile, 'utf8');
    const woken = session();
    slow = true;   // the second one reads what was told before the first is done, and gets it later
    const both = await Promise.all([woken.submit(turn), woken.submit(turn)]);
    slow = false;
    assert.deepEqual(both.map(e => e.context.length).sort(), [1, 2], 'two messages at once: told once');
    fs.writeFileSync(chatFile, told);
    for (const bad of ['', '{}', '{', null]) {
      if (bad === null) fs.unlinkSync(stateFile);
      else fs.writeFileSync(stateFile, bad);
      assert.equal(await restarted.submit(turn), turn);
    }
    fs.writeFileSync(stateFile, saved);
    assert.match((await restarted.submit(turn)).context[1], /was turned on/);
    assert.deepEqual(snapshot(), before, 'plugin folders are untouched');
    add('NewOn', 'New how-to');
    add('NewOff', 'Not shown', false);
    entries.delete('AOn');
    catalog.delete('AOn');
    await toggle(true);
    assert.deepEqual((await restarted.submit(turn)).context, ['Other',
      'Venclave: NewOn was turned on.\nNew how-to\n\nVenclave: AOn was turned off.']);
    assert.equal(await restarted.submit(turn), turn);
    plugin.stop();
    assert.equal(read(), '');
    assert.deepEqual(await first.prompt(), prompt);
    assert.equal(fs.readFileSync(stateFile, 'utf8'), '');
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
    assert.equal(plugin.settings, undefined);

    console.log('introducetest passed');
  } finally {
    plugin.stop();
    delete globalThis.__claudePlugins;
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
