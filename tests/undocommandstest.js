// What commands and helpers changed comes back too, and nothing of the person goes. Real git, real files, no engine and no AI.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { execFileSync } = require('node:child_process');
const { open } = require('../plugins/Undo/server');
const base = fs.realpathSync.native(fs.mkdtempSync(path.join(process.env.UNDO_TEST_TEMP || os.tmpdir(), 'undo-commands-')));
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@x', ...args], { cwd, encoding: 'utf8', windowsHide: true });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let count = 0, bridge, home, data;

// A project and chats in it. A chat's `request` runs steps the way the engine tells of them.
function project({ repo = true, files = {}, cwd = path.join(base, `p${++count}`) } = {}) {
  const at = name => path.join(cwd, name);
  const put = (name, text) => { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), text); };
  const get = name => fs.existsSync(at(name)) ? fs.readFileSync(at(name)).toString('latin1') : null;
  fs.mkdirSync(cwd, { recursive: true });
  for (const [name, text] of Object.entries(files)) put(name, text);
  if (repo) { git(cwd, 'init', '-q'); git(cwd, 'add', '-A'); git(cwd, 'commit', '-qm', 'x', '--allow-empty'); }
  return { cwd, at, put, get, chat: () => chat(cwd, at) };
}
function chat(cwd, at) {
  const session = crypto.randomUUID(), { VENCLAVE_UNDO_PORT: port, VENCLAVE_UNDO_TOKEN: token } = bridge.env(session), rows = [];
  const post = (way, query, body) => fetch(`http://127.0.0.1:${port}/${way}?session=${session}${query}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body });
  const add = (type, content, more) => rows.push({ type, sessionId: session, cwd, timestamp: new Date().toISOString(), message: { content }, ...more });
  const write = () => { fs.mkdirSync(path.join(home, 'projects', 'x'), { recursive: true }); fs.writeFileSync(path.join(home, 'projects', 'x', session + '.jsonl'), rows.map(row => JSON.stringify(row)).join('\n')); };
  sessions.set(session, { cliSessionId: session });
  let turn;
  const self = {
    session,
    undo: async (query = '') => (await post('undo', '&' + query)).text(),
    async begin({ settle = true } = {}) {
      add('user', 'do it', { uuid: crypto.randomUUID() }); write();
      turn = { at: Date.now(), ids: [], tools: [] };
      assert.equal((await post('turn', '', JSON.stringify({ begin: { at: turn.at, cwd } }))).status, 204);
      if (settle) { await self.undo('back=99'); await wait(30); }
    },
    async command(job, more = {}) {
      const id = 'toolu_' + crypto.randomUUID(), from = Date.now();
      add('assistant', [{ type: 'tool_use', id, name: 'Bash', input: {} }]); add('user', [{ type: 'tool_result', tool_use_id: id }], { toolUseResult: {} }); write();
      turn.ids.push(id);
      await job();
      turn.tools.push({ from, to: Date.now(), sure: true, ...more });
      await wait(50);
    },
    edit(name, text) {
      let found; try { found = fs.statSync(at(name)).mtimeMs; } catch {}
      return self.command(() => fs.writeFileSync(at(name), text), { file: at(name), found });
    },
    async end() {
      await post('turn', '', JSON.stringify({ end: { to: Date.now(), ids: turn.ids, tools: turn.tools } }));
      await self.undo('back=99');   // it waits for the picture
    },
    async request(...jobs) { await self.begin(); for (const job of jobs) await self.command(job); await self.end(); },
  };
  return self;
}
const sessions = new Map();

const cases = {
  async 'a command’s changes go back byte for byte, and forward again'() {
    for (const repo of [true, false]) {
      const files = { 'a.txt': 'one\r\ntwo\r\n', 'gone/deep/old.txt': 'keep me', 'pic.bin': Buffer.from([0, 255, 13, 10, 0, 10]), 'mine.txt': 'mine', 'räd \u{1F600}.txt': 'x', '.gitignore': 'skip/\n' };
      const p = project({ repo, files }), c = p.chat(), index = repo && fs.readFileSync(p.at('.git/index'));
      await c.request(() => { p.put('a.txt', 'one\nAI\n'); p.put('new/made.txt', 'n'); fs.rmSync(p.at('gone'), { recursive: true }); p.put('pic.bin', 'broken'); p.put('räd \u{1F600}.txt', 'y'); p.put('skip/i.txt', 'i'); });
      const look = await c.undo();
      assert.match(look, /Would restore .*a\.txt \+2 -2 \[a command\]/); assert.match(look, /made\.txt \+0 -1 \(remove\) \[a command\]/); assert.match(look, /old\.txt \+1 -0/); assert.match(look, /pic\.bin \(not text\)/);
      assert.match(look, /Before the request at/); assert.match(look, /ignored files, files over 2 MB/); assert(!look.includes('i.txt')); assert(!look.includes('Bash changes'));
      assert.equal(p.get('a.txt'), 'one\nAI\n', 'looking changes nothing');
      const did = await c.undo('apply=true');
      assert(!/Refused/.test(did), did);
      for (const [name, text] of Object.entries(files)) assert.equal(p.get(name), Buffer.from(text).toString('latin1'), name);
      assert.equal(p.get('new/made.txt'), null); assert.equal(p.get('skip/i.txt'), 'i');
      assert.match(await c.undo('redo=true&apply=true'), /Restored/);
      assert.equal(p.get('a.txt'), 'one\nAI\n'); assert.equal(p.get('new/made.txt'), 'n'); assert.equal(p.get('gone/deep/old.txt'), null); assert.equal(p.get('pic.bin'), 'broken');
      assert.match(await c.undo('apply=true'), /Restored .*made\.txt/, 'and back once more'); assert.equal(p.get('new/made.txt'), null);
      if (repo) { assert(index.equals(fs.readFileSync(p.at('.git/index')))); assert.equal(git(p.cwd, 'status', '--porcelain'), ''); }
      assert(!fs.readdirSync(p.cwd).some(name => name.startsWith('.venclave')));
    }
  },
  async 'what the person wrote stays'() {
    const p = project({ files: { 'mine.txt': 'mine', 'later.txt': 'x', 'both.txt': 'x', 'never.txt': 'x' } }), c = p.chat();
    await c.begin();
    await c.command(() => { p.put('later.txt', 'AI'); p.put('both.txt', 'AI'); });
    p.put('mine.txt', 'mine, more'); p.put('both.txt', 'AI and me'); p.put('draft.txt', 'my draft'); await wait(50);
    await c.command(() => p.put('made.txt', 'n'));
    await c.end();
    p.put('later.txt', 'AI, then me');
    const did = await c.undo('apply=true');
    assert.match(did, /Restored .*made\.txt/); assert.match(did, /Refused .*later\.txt: changed since this request/);
    for (const name of ['mine.txt', 'both.txt', 'draft.txt']) assert.match(did, new RegExp(`Refused .*${name.replace('.', '\\.')}: not changed by a tool of this chat`));
    assert.deepEqual(['mine.txt', 'both.txt', 'later.txt', 'draft.txt', 'made.txt'].map(p.get), ['mine, more', 'AI and me', 'AI, then me', 'my draft', null]);
    assert.match(await c.undo('apply=true&file=later.txt'), /Refused .*later\.txt: changed since/, 'a name does not make a later change go');
    const named = await c.undo('apply=true&file=both.txt');
    assert.match(named, /Restored .*both\.txt/); assert(!named.includes('mine.txt')); assert.equal(p.get('both.txt'), 'x');
    await c.undo('redo=true&apply=true'); assert.equal(p.get('both.txt'), 'AI and me');
  },
  async 'several requests, and one where only the person wrote is not counted'() {
    const p = project({ files: { 'a.txt': '0', 'b.txt': '0' } }), c = p.chat();
    await c.request(() => p.put('a.txt', '1'));
    await c.request(() => { p.put('a.txt', '2'); p.put('b.txt', '2'); });
    await c.begin(); await c.command(() => {}); p.put('note.txt', 'me'); await wait(50); await c.command(() => {}); await c.end();
    const one = await c.undo(); assert.match(one, /a\.txt/); assert(!one.includes('note.txt'));
    await c.undo('back=2&apply=true');
    assert.deepEqual(['a.txt', 'b.txt', 'note.txt'].map(p.get), ['0', '0', 'me']);
    const q = project({ files: { 'a.txt': '0' } }), d = q.chat();
    await d.request(() => q.put('a.txt', '1')); q.put('a.txt', 'me'); await d.request(() => q.put('a.txt', '2'));
    assert.match(await d.undo('back=2&apply=true'), /Refused .*a\.txt: changed between these requests/); assert.equal(q.get('a.txt'), '2');
    await d.undo('apply=true'); assert.equal(q.get('a.txt'), 'me');
  },
  async 'a command before or after Claude’s own edit'() {
    const p = project({ files: { 'f.txt': 'old' } }), c = p.chat();
    await c.begin();
    await c.command(() => p.put('copy.txt', 'copied')); await c.edit('copy.txt', 'edited');
    await c.edit('f.txt', 'new'); await c.command(() => p.put('f.txt', 'new, formatted'));
    await c.edit('own.txt', 'own');
    await c.end();
    const look = await c.undo();
    for (const name of ['copy', 'f']) assert.match(look, new RegExp(`${name}\\.txt .*\\[Claude’s tool and a command\\]`));
    assert.match(look, /own\.txt .*\[Claude’s tool\]/);
    await c.undo('apply=true'); assert.deepEqual(['copy.txt', 'f.txt', 'own.txt'].map(p.get), [null, 'old', null]);
    // The person wrote before the edit: it can't go to before that.
    const q = project({ files: { 'f.txt': 'old' } }), d = q.chat();
    await d.begin(); q.put('f.txt', 'me'); await wait(50); await d.edit('f.txt', 'me, AI'); await d.end();
    await d.undo('apply=true'); assert.equal(q.get('f.txt'), 'me, AI');
  },
  async 'undo is no change to undo, and what follows it is'() {
    const p = project({ files: { 'a.txt': '0' } }), c = p.chat();
    await c.request(() => p.put('a.txt', '1'));
    await c.begin(); await c.command(() => c.undo('apply=true')); await c.command(() => p.put('b.txt', 'b')); await c.end();
    assert.equal(p.get('a.txt'), '0');
    const look = await c.undo(); assert.match(look, /b\.txt/); assert(!look.includes('a.txt'), look);
  },
  async 'only what undo wrote counts as its own, also for another chat'() {
    const p = project({ files: { 's.txt': '0', 'mine.txt': 'old' } }), c = p.chat(), d = p.chat();
    await d.request(() => p.put('s.txt', '1'));
    await c.begin(); await d.begin(); await d.command(() => d.undo('apply=true'), { undo: true }); await d.end();
    await c.command(() => fs.appendFileSync(p.at('s.txt'), ', mine')); await c.end();
    assert.match(await c.undo('apply=true'), /Refused .*s\.txt: another chat worked/); assert.equal(p.get('s.txt'), '0, mine');
    await c.begin(); await c.command(async () => { await c.undo(); p.put('mine.txt', 'my words'); await wait(30); }, { undo: true });
    await c.edit('mine.txt', 'my words, AI'); await c.end();
    await c.undo('apply=true'); assert.equal(p.get('mine.txt'), 'my words, AI');
  },
  async 'two chats in one folder'() {
    const p = project({ files: { 'a.txt': '0', 'sub/b.txt': '0' } }), c = p.chat(), d = project({ repo: false, cwd: p.at('sub') }).chat();
    await c.begin(); await d.begin();
    await Promise.all([c.command(async () => { p.put('a.txt', '1'); await wait(60); }), d.command(async () => { p.put('sub/b.txt', '1'); await wait(60); })]);
    await c.command(() => p.put('only.txt', 'c'));
    await c.end();
    assert.match(await c.undo(), /Refused .*only\.txt: another chat worked/, 'nobody knows yet what the other one does');
    await d.end();
    assert.match(await c.undo('apply=true'), /Refused .*only\.txt: another chat worked/, 'the other one ran commands meanwhile'); assert.equal(p.get('only.txt'), 'c');
    const did = await c.undo('apply=true&file=only.txt');
    assert.match(did, /Restored .*only\.txt/); const look = await c.undo(); for (const name of ['a', 'b']) assert.match(look, new RegExp(`Refused .*${name}\\.txt: another chat worked`));
    assert.deepEqual(['a.txt', 'sub/b.txt', 'only.txt'].map(p.get), ['1', '1', null]);
    await c.undo('apply=true&file=' + encodeURIComponent(p.at('a.txt'))); assert.deepEqual(['a.txt', 'sub/b.txt'].map(p.get), ['0', '1']);
  },
  async 'a file another chat wrote before this one'() {
    for (const first of ['edit', 'command']) for (const early of [true, false]) {
      const p = project({ files: { 's.txt': '0' } }), c = p.chat(), d = p.chat();
      await c.begin(); await d.begin();
      await (first === 'edit' ? d.edit('s.txt', 'theirs') : d.command(() => p.put('s.txt', 'theirs')));
      if (early) await d.end();
      await c.command(() => fs.appendFileSync(p.at('s.txt'), ', mine')); await c.end(); if (!early) await d.end();
      assert.match(await c.undo('apply=true'), /Refused .*s\.txt: another chat worked/); assert.equal(p.get('s.txt'), 'theirs, mine');
    }
  },
  async 'a file that became a folder, and a folder that became a file'() {
    const p = project({ files: { x: 'file', 'd/f.txt': 'f' } }), c = p.chat();
    await c.request(() => { fs.rmSync(p.at('x')); p.put('x/deep/y.txt', 'y'); fs.rmSync(p.at('d'), { recursive: true }); p.put('d', 'file now'); });
    await c.undo('apply=true'); assert.deepEqual(['x', 'd/f.txt'].map(p.get), ['file', 'f']);
    await c.undo('redo=true&apply=true'); assert.deepEqual(['x/deep/y.txt', 'd'].map(p.get), ['y', 'file now']);
  },
  async 'keys are never copied, and a request without a picture is not skipped'() {
    const p = project({ repo: false, files: { 'a.txt': '0', '.env': 'KEY=sekret' } }), c = p.chat(), log = path.join(data, 'pictures', 'turns.jsonl');
    await c.request(() => p.put('a.txt', '1'));
    const { dir } = JSON.parse(fs.readFileSync(log, 'utf8'));
    assert(!git(dir, 'cat-file', '--batch-all-objects', '--batch').includes('sekret'));
    const before = fs.readFileSync(log); await c.request(() => p.put('b.txt', '1')); fs.writeFileSync(log, before);
    assert(!(await c.undo('apply=true')).includes('Restored')); assert.equal(p.get('a.txt'), '1');
  },
  async 'work in the background is not sure'() {
    const p = project(), c = p.chat();
    await c.begin(); await c.command(() => p.put('log.txt', 'x'), { sure: false }); await c.end();
    assert.match(await c.undo('apply=true'), /Refused .*log\.txt: .*background/); assert.equal(p.get('log.txt'), 'x');
  },
  async 'a tool that began before the picture was done'() {
    const p = project({ files: { 'a.txt': '0' } }), c = p.chat();
    await c.begin({ settle: false }); p.put('a.txt', '1');
    await c.command(() => c.undo('back=99')); await c.command(() => { p.put('a.txt', '2'); p.put('b.txt', 'b'); }); await c.end();
    const did = await c.undo('apply=true');
    assert.match(did, /may not be all/); assert.match(did, /Restored .*b\.txt/); assert.notEqual(p.get('a.txt'), '1', 'never to a state half way');
    await c.begin(); await c.command(() => {}, { from: 0 }); await c.end();
    const none = await c.undo('apply=true'); assert.match(none, /may not be all/, 'it does not go to an older request instead'); assert(!none.includes('b.txt'));
  },
  async 'large, locked and linked files, and a project in the project'() {
    const p = project({ files: { 'grows.txt': 'small', 'a.txt': '0' } }), c = p.chat();
    p.put('inner/x.txt', 'x'); git(p.at('inner'), 'init', '-q'); p.put('big.dat', Buffer.alloc(3 << 20));
    await c.request(() => { p.put('grows.txt', Buffer.alloc(3 << 20, 'x')); p.put('a.txt', '1'); p.put('big.dat', 'small now'); });
    const did = await c.undo('apply=true');
    assert.match(did, /Restored .*a\.txt/); for (const name of ['grows.txt', 'big.dat']) assert.match(did, new RegExp(`Refused .*${name}: over 2 MB`));
    assert.equal(p.get('big.dat'), 'small now'); assert.equal(p.get('grows.txt').length, 3 << 20);
    if (process.platform !== 'win32') return;
    await c.begin();
    const held = fs.openSync(p.at('held.db'), 0x10000000 | fs.constants.O_CREAT | fs.constants.O_RDWR);
    try { await c.command(() => p.put('a.txt', '2')); await c.end(); assert.match(await c.undo('apply=true'), /Restored .*a\.txt/); } finally { fs.closeSync(held); }
    assert.equal(p.get('a.txt'), '0');
  },
  async 'without git, or in a folder that is too broad, it says so'() {
    const c = project({ repo: false, cwd: os.homedir() }).chat();
    await c.begin(); await c.command(() => {}); await c.end();
    const row = JSON.parse(fs.readFileSync(path.join(data, 'pictures', 'turns.jsonl'), 'utf8').trim().split('\n').at(-1));
    assert.equal(row.no, 'this folder is too broad');
    assert.match(await c.undo(), /Bash changes and conversation are not undone\. Commands are not covered here: this folder is too broad\./);
    const { placeOf } = require('../plugins/Undo/pictures'), { PATH, ProgramFiles } = process.env;
    for (const folder of [path.parse(base).root, process.env.SystemRoot].filter(Boolean)) await assert.rejects(placeOf(folder, data), /too broad/);
    try { process.env.PATH = base; process.env.ProgramFiles = base; await assert.rejects(placeOf(base, data), /no git/); } finally { process.env.PATH = PATH; if (ProgramFiles) process.env.ProgramFiles = ProgramFiles; }
  },
  async 'a worktree, a folder below the project, and one that the project ignores'() {
    const p = project({ files: { '.gitignore': 'out/\n', 'sub/a.txt': '0' } });
    git(p.cwd, 'worktree', 'add', '-q', p.at('out/tree'));
    for (const [cwd, name] of [['out/tree', 'sub/a.txt'], ['sub', 'a.txt'], ['out/plain', 'a.txt']]) {
      const q = project({ repo: false, cwd: p.at(cwd) }), c = q.chat(), was = q.get(name);
      await c.request(() => { q.put(name, '1'); });
      assert.match(await c.undo('apply=true'), /Restored/, cwd); assert.equal(q.get(name), was);
    }
  },
  async 'a command that deletes all, the project’s git too'() {
    const files = { 'a.txt': '0', 'd/b.txt': '1' }, p = project({ files }), c = p.chat();
    await c.request(() => { for (const name of fs.readdirSync(p.cwd)) fs.rmSync(p.at(name), { recursive: true, force: true }); });
    await c.undo('apply=true'); for (const name of Object.keys(files)) assert.equal(p.get(name), files[name]);
  },
  async 'a moved file, one that is not ignored any more, and a folder linked from elsewhere'() {
    const p = project({ files: { 'a.txt': '0', '.gitignore': '.cfg\n' } }), c = p.chat(), q = project({ files: { 'far.txt': 'far' } });
    p.put('.cfg', 'KEY=1'); if (process.platform === 'win32') fs.symlinkSync(q.cwd, p.at('link'), 'junction');
    await wait(50);
    await c.request(() => { fs.renameSync(p.at('a.txt'), p.at('b.txt')); p.put('.gitignore', ''); p.put('.cfg', 'KEY=2'); q.put('far.txt', 'AI'); });
    const did = await c.undo('apply=true&file=.cfg'); assert.match(did, /Refused .*\.cfg: it was there before/); assert.equal(p.get('.cfg'), 'KEY=2');
    await c.undo('apply=true'); assert.deepEqual(['a.txt', 'b.txt', '.gitignore', '.cfg'].map(p.get), ['0', null, '.cfg\n', 'KEY=2']); assert.equal(q.get('far.txt'), 'AI');
  },
  async 'many files at once, and too many'() {
    const files = Object.fromEntries(Array.from({ length: 1100 }, (_, i) => [`d${i % 9}/f${i}.txt`, `old ${i}`])), p = project({ files }), c = p.chat(), names = Object.keys(files);
    await c.request(() => { for (const name of names.slice(0, 900)) p.put(name, 'new'); });
    const did = await c.undo('apply=true');
    assert.equal(did.match(/^Restored/gm).length, 900); for (const name of names) assert.equal(p.get(name), files[name]);
    assert.equal((await c.undo('redo=true&apply=true')).match(/^Restored/gm).length, 900);
    await c.request(() => { for (const name of names) p.put(name, 'newer'); });
    assert.match(await c.undo('apply=true'), /changed 1100 files at once/); assert.equal(p.get(names[0]), 'newer');
  },
  async 'old stores go when a new one is made, and the largest when all are too large'() {
    const { clean } = require('../plugins/Undo/pictures'), all = path.join(data, 'pictures'), week = Math.floor(Date.now() / (7 * 864e5));
    const store = (letter, back, size, days) => {
      const name = `${letter.repeat(16)}-${week - back}`, ready = path.join(all, name, 'ready');
      fs.mkdirSync(path.join(all, name, 'objects', 'aa'), { recursive: true }); fs.writeFileSync(path.join(all, name, 'objects', 'aa', 'x'), Buffer.alloc(size)); fs.writeFileSync(ready, '');
      fs.utimesSync(ready, new Date(Date.now() - days * 864e5), new Date(Date.now() - days * 864e5));
      return name;
    };
    const there = names => names.map(name => fs.existsSync(path.join(all, name)));
    const c = project({ files: { 'a.txt': '0' } }).chat(); await c.request(() => {});
    const old = store('a', 5, 10, 30); await wait(200); assert.deepEqual(there([old]), [true]);
    const made = project({ files: { 'b.txt': '0' } }).chat(); await made.request(() => {});
    for (let i = 0; i < 40 && there([old])[0]; i++) await wait(50);
    assert.deepEqual(there([old]), [false], 'the worker runs on, only a store was made');
    fs.rmSync(all, { recursive: true, force: true });
    const names = [store('b', 2, 3000, 12), store('b', 1, 1000, 3), store('b', 0, 3000, 0), store('c', 2, 2000, 12)];
    await clean(data, 1e4); assert.deepEqual(there(names), [true, true, true, true]);
    await clean(data, 7000); assert.deepEqual(there(names), [false, true, true, true], 'the oldest of the largest project');
    await clean(data, 1); assert.deepEqual(there(names), [false, false, true, false], 'never one of the last day');
  },
  async 'after the store broke it goes on'() {
    const p = project({ files: { 'a.txt': '0' } }), c = p.chat();
    await c.request(() => p.put('a.txt', '1'));
    const row = JSON.parse(fs.readFileSync(path.join(data, 'pictures', 'turns.jsonl'), 'utf8').trim().split('\n').at(-1));
    fs.writeFileSync(path.join(row.dir, 'index'), 'broken'); fs.writeFileSync(path.join(row.dir, 'index.lock'), '');
    await c.request(() => p.put('a.txt', '2'));
    await c.undo('apply=true'); assert.equal(p.get('a.txt'), '1');
  },
};

(async () => {
  const only = process.argv[2];
  for (const [name, run] of Object.entries(cases)) {
    if (only && !name.includes(only)) continue;
    home = path.join(base, 'home' + ++count); data = path.join(base, 'data' + count); fs.mkdirSync(home);
    bridge = await open(() => sessions, home, data);
    try { const at = Date.now(); await run(); console.log(`ok ${name}, ${Date.now() - at} ms`); }
    catch (error) { console.error(`FAILED ${name}\n${error.stack}`); process.exitCode = 1; }
    finally { bridge.close(); await wait(50); }
  }
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  if (!process.exitCode) console.log('undocommandstest ok');
})();
