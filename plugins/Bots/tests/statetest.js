const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { states } = require('../core/state');
const { round } = require('../core/bot');
const { append } = require('../core/outbox');
const { bots } = require('../core/bots');

async function test(dir) {
  const store = states(dir), id = 'scout';
  let resume;
  const poll = round(dir, [], () => {}, () => new Promise(resolve => { resume = resolve; }), undefined, { id, record: () => ({ last: 1 }) });
  await new Promise(setImmediate);
  store.change(id, state => ({ ...state, outbox: [{ id: 'news', dossier: 'News', ready: 0 }] }));
  resume();
  await poll;
  assert.equal(store.load(id).outbox[0].id, 'news');

  const many = append({}, Array.from({ length: 104 }, (_, i) => ({ id: String(i), url: 'https://github.com/x/y/pull/1' })));
  assert.equal(many.outbox.length, 100);
  assert.equal(many.compacted, 4);
  assert.match(many.outbox[0].dossier, /5 older PR updates combined.*pull\/1/);
  const unique = append({}, Array.from({ length: 101 }, (_, i) => ({ id: String(i), url: `https://github.com/x/y/pull/${i}` })));
  assert.match(unique.outbox[0].dossier, /2 older PR updates combined across pull requests/);

  fs.rmSync(path.join(dir, `${id}.json`));
  const callbacks = new Set(), timers = { setTimeout(fn) { callbacks.add(fn); return fn; }, clearTimeout(fn) { callbacks.delete(fn); } };
  const sessions = new Map();
  let sent = 0, transcript, fail;
  const app = {
    sessions,
    async startSession({ cwd, permissionMode }) { sessions.set('local', { cwd, permissionMode, backend: { kind: 'local' } }); return 'local'; },
    async updateSession() {}, async getSession(id) { return sessions.get(id); }, canRestartForModelNow: () => true,
    async sendMessage(id, message, images, { messageUuid }) {
      sent++;
      transcript = [{ type: 'user', uuid: messageUuid }, { type: 'assistant', message: { content: [{ type: 'text', text: 'Done' }] } }];
      return { delivered: true };
    },
    async getTranscript() { return transcript; },
  };
  const options = { dir, timers, app: () => app, now: () => 1700000000000 };
  let api = bots(options);
  assert.equal(api.add({ name: 'Scout', job: 'Read', perDay: 0 }).id, id);
  store.change(id, state => ({ ...state, outbox: [{ id: 'news', dossier: 'News', ready: 0 }] }));
  assert.equal(callbacks.size, 0);
  assert.equal(api.list()[0].pendingJobs, 1);
  assert.equal(store.load(id).budget, undefined);
  api.change(id, { perDay: 6 });
  const target = path.join(dir, `${id}.json`), rename = fs.renameSync, write = fs.writeFileSync;
  function inject(contents) {
    try { return fail?.(JSON.parse(contents)); } catch { return false; }
  }
  const fire = async () => { const fn = [...callbacks][0]; callbacks.delete(fn); await fn(); };
  for (const stage of ['write', 'rename']) {
    fs.writeFileSync = (file, data, ...args) => {
      if (stage === 'write' && file === `${target}.tmp` && inject(data)) throw Object.assign(Error('disk full'), { code: 'ENOSPC' });
      return write(file, data, ...args);
    };
    fs.renameSync = (from, to) => {
      if (stage === 'rename' && to === target && inject(fs.readFileSync(from, 'utf8'))) throw Object.assign(Error('disk full'), { code: 'ENOSPC' });
      return rename(from, to);
    };
    try {
      fail = state => state.outbox?.length === 0;
      assert.throws(() => api.dismiss(id), /disk full/);
      assert.equal(store.load(id).outbox.length, 1);
      fail = state => !!state.inFlight;
      await fire();
      assert.equal(sent, 0);
      assert.equal(store.load(id).inFlight, undefined);
      api.stop(); api = bots(options);
      fail = state => !!state.finished;
      await fire();
      assert.equal(sent, 1);
      assert.equal(api.list()[0].result, 'Done');
      assert.match(api.list()[0].trouble, /disk full/);
      assert.equal(store.load(id).outbox.length, 1);
      assert.deepEqual(store.load(id).inFlight, ['news']);
      api.stop(); api = bots(options);
      assert.equal(callbacks.size, 0);
      api.run(id, { job: 'Do not pay again' });
      await new Promise(setImmediate);
      assert.equal(sent, 1);
    } finally { fail = undefined; fs.renameSync = rename; fs.writeFileSync = write; }
    api.dismiss(id);
    store.change(id, state => ({ ...state, outbox: [{ id: 'news', dossier: 'News', ready: 0 }] }));
    sent = 0;
    api.stop(); api = bots(options);
  }
  await fire();
  assert.equal(store.load(id).finished.result, 'Done');
  assert.deepEqual(store.load(id).outbox, []);
  assert.equal(store.load(id).inFlight, undefined);
  const other = api.add({ name: 'Other', job: 'Read', perDay: 0 }).id;
  const hand = { why: 'Why', done: 'Done', proof: 'Proof', needed: 'Next' };
  fs.renameSync = (from, to) => { if (to === path.join(dir, `${other}.json`)) throw Error('disk full'); return rename(from, to); };
  try { assert.throws(() => api.handover(id, other, hand), /disk full/); } finally { fs.renameSync = rename; }
  for (let i = 0; i < 5; i++) assert.match(api.handover(id, other, { ...hand, why: `Branch ${i}` }), /queued/);
  assert.match(api.handover(id, other, hand), /five/);
  api.remove(other);
  const third = api.add({ name: 'Third', job: 'Read', perDay: 0 }).id;
  assert.match(api.handover(id, third, hand), /five/);
  // A bot that starts over gives the job no new handovers, and neither does a damaged count.
  fs.writeFileSync(path.join(dir, `${third}.json`), 'damaged'); api.restart(third);
  assert.match(api.handover(id, third, { ...hand, why: 'Again' }), /five/);
  const { root } = store.load(id).finished, counts = path.join(dir, '.handovers.json');
  for (const text of ['{', '[]', JSON.stringify({ [root]: 'x' }), JSON.stringify({ [root]: -1 })]) { fs.writeFileSync(counts, text); assert.match(api.handover(id, third, { ...hand, why: 'Again' }), /five/); }
  store.change(id, state => ({ ...state, finished: { ...state.finished, root: 'a-later-job', step: 0 } }));
  assert.match(api.handover(id, third, { ...hand, why: 'Later' }), /queued/);
  // One of two items in work goes: the other can still be dismissed.
  store.change(id, state => ({ ...state, outbox: [{ id: 'a', dossier: 'A', ready: 0 }, { id: 'b', dossier: 'B', ready: 0 }], inFlight: ['a', 'b'] }));
  api.dismiss(id, ['a']); assert.deepEqual(store.load(id).inFlight, ['b']);
  // GitHub didn't say who the user is: that is no damage.
  store.change(id, state => ({ ...state, login: null })); assert(!store.load(id).damaged);
  // Only what the person saw goes away.
  store.change(id, state => ({ ...state, outbox: [{ id: 'seen', dossier: 'A', ready: 0 }, { id: 'late', dossier: 'B', ready: 0 }], inFlight: ['seen'] }));
  api.dismiss(id, ['seen']);
  assert.deepEqual(store.load(id).outbox.map(row => row.id), ['late']);
  assert.equal(store.load(id).inFlight, undefined);
  api.dismiss(id, []);
  assert.equal(store.load(id).outbox.length, 1);
  api.stop();
  // A damaged state costs nothing, keeps its file, and starts over only when asked, with the limit used up.
  const broken = ['', '{"budget":{"sta', 'null', '[]', '{"budget":{"starts":null}}', '{"budget":{"time":1,"starts":["x"]}}', '{"budget":7}', '{"outbox":{}}', '{"outbox":[null]}', '{"inFlight":"news"}', '{"inFlight":[]}', '{"inFlight":["gone"],"outbox":[]}',
    '{"outbox":[{"id":"a","ready":0,"dossier":"A"},{"id":"b","ready":0,"handover":""}]}', '{"outbox":[{"id":"a","ready":0,"handover":"A","lineage":{"root":"r","step":-1}}]}',
    '{"stats":{"found":7}}', '{"stats":[]}', '{"finished":"x"}', '{"finished":{"root":"r","history":{"k":1}}}', '{"received":3}', '{"repos":[]}', '{"pulls":"x"}', '{"compacted":"1"}'];
  for (const text of broken) {
    fs.writeFileSync(target, text);
    sent = 0; callbacks.clear(); api = bots(options);
    await api.look(id); api.run(id, { job: 'Pay' }); await new Promise(setImmediate);
    const row = api.list().find(b => b.id === id);
    assert.equal(sent, 0); assert.equal(row.damaged, true); assert.match(row.trouble, /damaged/);
    assert.equal(fs.readFileSync(target, 'utf8'), text);
    api.restart(id);
    assert.equal(api.list().find(b => b.id === id).damaged, false);
    api.change(id, { perDay: 100 });   // a higher limit frees nothing today
    api.run(id, { job: 'Pay' }); await new Promise(setImmediate);
    assert.equal(sent, 0);
    api.change(id, { perDay: 6 });
    api.stop();
  }
  assert.equal(fs.readdirSync(dir).filter(name => name.startsWith(`${id}.json.damaged`)).length, broken.length);
}

const parent = process.argv[2] || require('node:os').tmpdir();
const dir = fs.mkdtempSync(path.join(parent, 'bots-state-'));
test(dir).then(() => console.log('Bots state tests passed'), err => { console.error(err); process.exitCode = 1; })
  .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
