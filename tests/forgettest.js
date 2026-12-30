const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { plan, rewrite } = require('../plugins/Forget/rows');
const root = fs.mkdtempSync(path.join(__dirname, 'forget-'));
const session = require('node:crypto').randomUUID();
const chat = { cliSessionId: session, query: null, backend: { kind: 'local' } };
chat.model = 'test';
function wake() { chat.query = {}; }
wake();
const sessions = new Map([['local_one', chat]]);
const file = path.join(root, 'one', session + '.jsonl');
const row = (uuid, content, type = 'user') => ({ uuid, parentUuid: 'Ada', type, message: { content }, path: '/Ada' });
const screen = [row('old', 'Ada'), { subtype: 'compact_boundary' }, row('Ada', 'ADA Adams éAda Ada! C++'),
  row('call', [{ type: 'thinking', thinking: 'Ada', signature: 'signed' }, { type: 'thinking', thinking: 'keep', signature: 'Ada' },
    { type: 'tool_use', name: 'mcp__forget__context', id: 'Ada', input: { words: ['Ada'] } }], 'assistant'),
  row('result', [{ type: 'tool_result', tool_use_id: 'Ada', content: [{ type: 'text', text: 'ada' }] }]),
  row('answer', 'Ada', 'assistant')];
const source = screen.map(r => JSON.stringify(r)).join('\r\n') + '\r\n';
const input = { do: 'forget', words: ['Ada', 'C++'] };
const { live } = require('../plugins/Forget/live');
const store = path.join(root, session + '.json');
const edit = () => rewrite(file, input, store, () => true);
const wait = require('node:timers/promises').setTimeout;
const messages = () => read().trimEnd().split('\n').map(JSON.parse);
const page = () => ({ messages: messages(), hasMore: true });
const port = {}, lines = [], calls = [];
let decline = true, pending = false, hang, fail, warmed, exit;
const app = {
  sessions, canRestartForModelNow: () => !chat.turn, restartLosesWorkKind: () => chat.background,
  permissionBroker: { hasPendingFor: () => pending },
  async applyModelByRestart(id, model) {
    calls.push(id); assert.equal(model, chat.model);
    if (decline) { decline = false; return 'busy'; }
    if (fail) throw Error('restart failed');
    await this.stopSession(id);
    await this.warmSession(id, opts);
    return 'restarted';
  },
  async stopSession() {
    chat.query = null;
    chat.lastCliExit = { exited: new Promise(resolve => { exit = resolve; if (!hang) setTimeout(resolve, 20, true); }) };
  },
  warmSession(id, args) {
    assert.equal(this, app); assert.equal(args, opts);
    if (id !== 'local_one') return port;
    warmed = messages(); wake();
  },
  readTranscriptForRenderer(opts, web) { return web === -1 ? page() : port; },
  getTranscript: messages, getTranscriptTail: page, getTranscriptPage: page, getTranscriptToCopy: async () => messages(),
};
const opts = { sessionId: 'local_one' }, warm = app.warmSession;
const original = app.readTranscriptForRenderer;
const connect = () => live(app, root, root, line => lines.push(line), 3, 75);
let host = connect();
const run = options => host.run(session, options);
async function until(test) {
  for (let i = 0; i < 100; i++) { if (test()) return; await wait(5); }
  assert.fail('Timed out');
}
const read = () => fs.readFileSync(file, 'utf8');
(async () => {
try {
  fs.mkdirSync(path.dirname(file)); fs.writeFileSync(file, source);
  require('./forgetchecks')(root, file, store);
  fs.writeFileSync(file, source);
  const list = run({ do: 'list', path: 'ignored' });
  assert.equal(list.largest.length, 4); assert.equal(list.largest[0].id, 'Ada');
  assert.equal(list.totalBytes, list.largest.reduce((n, p) => n + p.bytes, 0));
  assert.match(host.run('../other', input), /No unique/);
  chat.backend.kind = 'remote'; assert.match(run(input), /No unique/); chat.backend.kind = 'local';
  sessions.set('local_two', chat); assert.match(run(input), /No unique/); sessions.delete('local_two');
  assert.throws(() => plan(source, { ...input, ids: ['call'] }));
  assert.equal(plan(source, { do: 'forget', ids: ['answer'] }).count, 1);
  const other = JSON.stringify(row('other', [{ type: 'tool_use', input: { file: 'Ada' }, name: 'Ada' }], 'assistant'));
  assert.equal(plan(other, input).protectedMatches, 3); assert.equal(plan(other, input).output, other);
  fs.appendFileSync(file, '{'); assert.throws(() => edit()); assert.equal(read(), source + '{');
  fs.writeFileSync(file, source);
  const sync = fs.fsyncSync, rename = fs.renameSync;
  try {
    fs.renameSync = () => { throw Error('locked'); };
    assert.throws(() => edit(), /locked/); assert.equal(read(), source);
    fs.renameSync = rename; let first = true; fs.fsyncSync = () => { if (first) fs.appendFileSync(file, '{}\n'); first = false; };
    assert.throws(() => edit(), /changed/); assert.equal(read(), source + '{}\n');
  } finally { fs.fsyncSync = sync; fs.renameSync = rename; }
  // The app writes a title line just before the swap, or is still writing it.
  fs.rmSync(store, { force: true }); fs.writeFileSync(file, source);
  const title = JSON.stringify({ type: 'custom-title', customTitle: 'T' }) + '\n', writer = fs.openSync(file, 'a');
  try { assert.throws(() => edit(), { code: 'EPERM' }); assert.equal(read(), source); } finally { fs.closeSync(writer); }
  try {
    fs.renameSync = (from, to) => { if (to === file) fs.appendFileSync(file, title); rename(from, to); };
    assert.equal(edit(), 7); assert(read().endsWith(title)); assert.equal(read().split('custom-title').length, 2);
    // No room to carry it over, or the PC goes off: the next start does it, once.
    // The same title stands earlier in the chat too.
    fs.rmSync(store); fs.writeFileSync(file, title + source); const append = fs.appendFileSync; let full = false;
    fs.renameSync = (from, to) => { if (to === file) { append(file, title); full = true; } rename(from, to); };
    fs.appendFileSync = (...all) => { if (full) throw Error('ENOSPC'); append(...all); };
    assert.equal(edit(), 7); fs.appendFileSync = append; assert(!read().endsWith(title));
    const { cleanup } = require('../plugins/Forget/rows');
    cleanup(root, root); assert(read().endsWith(title)); cleanup(root, root); assert.equal(read().split('custom-title').length, 3);
  } finally { fs.renameSync = rename; }
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [path.basename(file)]);
  fs.rmSync(store, { force: true }); fs.writeFileSync(file, source);
  assert.equal(edit(), 7); assert.equal(edit(), 0);
  const engine = read().trimEnd().split('\r\n').map(JSON.parse);
  assert.deepEqual(engine.map(({ message, ...meta }) => meta), screen.map(({ message, ...meta }) => meta));
  assert.deepEqual(engine[0], screen[0]); assert.equal(engine[2].message.content, '… Adams éAda …! …');
  const [thought, call] = engine[3].message.content;
  assert.deepEqual(thought, screen[3].message.content[1]); assert.deepEqual(call.input.words, ['…']);
  const [result] = engine[4].message.content;
  assert.equal(call.id, result.tool_use_id); assert.equal(result.content[0].text, '…');
  assert.equal(engine[5].message.content, '…'); assert.equal(screen[5].message.content, 'Ada');
  const restore = { do: 'restore' };
  assert.equal(rewrite(file, restore, store, () => true), 4);
  assert.equal(read(), source);
  assert.equal(app.readTranscriptForRenderer(opts, 9), port);
  chat.turn = true;
  assert.match(run(input), /7 matching places.*CLAUDE.md/);
  assert.match(run(input), /already waiting/);
  await wait(12); chat.turn = false; pending = true;
  await wait(12); pending = false; chat.queuedMessages = ['wait'];
  await wait(12); assert.equal(calls.length, 0);
  chat.queuedMessages = [];
  fs.appendFileSync(file, JSON.stringify(row('last', 'Ada stayed', 'assistant')) + '\n');
  const all = messages();
  await until(() => !chat.query); assert.deepEqual(messages(), all);
  assert.equal(app.warmSession('other', opts), port);
  await until(() => lines.length);
  assert.equal(calls.length, 2); assert.match(lines.pop(), /Forgot 8 places, 6 left in protected metadata/);
  assert(chat.query); assert.equal(app.warmSession, warm);
  assert.equal(warmed.at(-1).message.content, '… stayed');
  assert.equal(run({ do: 'list' }).largest.some(p => p.first === 'Ada stayed'), false);
  assert.equal(app.readTranscriptForRenderer({ sessionId: 'else' }, 9), port);
  assert.deepEqual(app.readTranscriptForRenderer(opts, 9).messages, all);
  assert.deepEqual(app.getTranscript('local_one'), all);
  assert.deepEqual(await app.getTranscriptToCopy('local_one'), all);
  assert.deepEqual(app.getTranscriptPage('local_one').messages, all);
  assert.equal(app.getTranscriptTail('local_one').hasMore, true);
  host.stop(); assert.equal(app.readTranscriptForRenderer, original);
  assert.deepEqual(app.getTranscript('local_one'), warmed);
  host = connect(); assert.deepEqual(app.getTranscript('local_one'), all);
  run({ do: 'forget', words: ['stayed'] }); await until(() => lines.length);
  assert.deepEqual(app.getTranscript('local_one'), all); lines.pop();
  run(restore); await until(() => lines.length);
  assert.match(lines.pop(), /Restored 5 rows, 0 left/);
  assert.deepEqual(messages(), all); assert(!fs.existsSync(store));
  fail = true; run(input); await until(() => lines.length);
  assert.match(lines.pop(), /cancelled: restart failed/); assert.equal(app.warmSession, warm); fail = false;
  hang = true; run(input); await until(() => lines.length);
  assert.match(lines.pop(), /cancelled: Engine still running/); assert.deepEqual(warmed, all); assert(chat.query);
  run(input); await until(() => !chat.query); host.stop(); assert.equal(app.warmSession, warm);
  exit(true); await until(() => chat.query); assert.deepEqual(messages(), all); hang = false;
  host = connect();
  try {
    let races = 0;
    fs.fsyncSync = () => { if (++races % 2 === 0) wake(); };
    run(input); await until(() => lines.length);
    assert.equal(races, 6); assert.match(lines.pop(), /cancelled/); assert.deepEqual(messages(), all);
  } finally { fs.fsyncSync = sync; }
  run(input); await until(() => lines.length); lines.pop();
  const cleaned = read();
  fs.rmSync(store); assert.deepEqual(app.getTranscript('local_one'), messages());
  assert.equal(read(), cleaned); fs.writeFileSync(file, all.map(r => JSON.stringify(r)).join('\n'));
  const starts = calls.length; await app.stopSession(); run(input);
  await until(() => lines.length); assert.match(lines.pop(), /Forgot.*Resumes/); assert.equal(calls.length, starts);
  fs.writeFileSync(file, all.map(r => JSON.stringify(r)).join('\n'));
  host.stop(); wake(); delete app.applyModelByRestart; host = connect();
  assert.match(run(input), /lacks/); assert.deepEqual(messages(), all);
  const handlers = {};
  require('../plugins/Forget/engine/hooks/forget.ts').register((name, filter, fn) => { handlers[name] = fn || filter; });
  const tool = 'mcp__forget__context', api = { tool: { register: async () => ({ tool }) } };
  await handlers['session.start'](api, {}, () => {});
  for (const action of ['forget', 'restore']) assert.match((await handlers['tool.run'](api, { tool, do: action, agentId: 'child' })).result, /main chat/);
  console.log('forgettest ok');
} finally { host.stop(); fs.rmSync(root, { recursive: true, force: true }); }
})();
