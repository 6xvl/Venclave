// The reload of one chat on stand-ins shaped like Claude's manager: node tests/reloadtest.js
const assert = require('assert');
const { manager, reload } = require('../plugins/_core/chats');
const nap = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const chat = more => ({ query: {}, model: 'claude-opus-5-6', backend: { kind: 'local' }, ...more });
  const calls = [], sessions = new Map();
  const app = {
    sessions, canRestartForModelNow: c => !c.isRunning, restartLosesWorkKind: (c, _now, how) => c.background ? 'background_task' : c.kind || (how?.asWait && c.answersSoon ? 'turn' : undefined),
    async applyModelByRestart(id, model) { calls.push([id, model]); if (sessions.get(id).late) { sessions.get(id).late = false; return 'busy'; } if (sessions.get(id).breaks) throw new Error('no'); return 'restarted'; },
  };
  assert.equal(manager({ a: { get exports() { throw new Error('x'); } }, b: { exports: { claudeCodeSessionManager: app } } }), app);
  assert.equal(manager({ a: { exports: {} } }), null);
  const said = {}, whys = {}, go = id => reload(app, id, (e, how) => { assert(!(id in said), 'told once'); said[id] = e ? e.message : how; }, why => (whys[id] = (whys[id] || []).concat(why)), 5);

  // A free one at once, on the model it has.
  sessions.set('free', chat()); go('free'); await nap(20);
  assert.equal(said.free, 'now'); assert.deepEqual(calls, [['free', 'claude-opus-5-6']]);
  // One that answers, or has a command in the background, only when that is over.
  for (const why of ['isRunning', 'background']) {
    calls.length = 0; sessions.set(why, chat({ [why]: true })); go(why); await nap(40);
    assert(!(why in said) && !calls.length, why + ' is left alone');
    sessions.get(why)[why] = false; await nap(40); assert.equal(said[why], 'now');
    assert.deepEqual(whys[why], [why === 'isRunning' ? 'answer' : 'background']);   // says once what it waits for
  }
  for (const [kind, why] of [['turn', 'answer'], ['loop', 'loop'], ['held_input', 'other']]) { sessions.set(kind, chat({ kind })); const stop = go(kind); await nap(15); stop(); assert.deepEqual(whys[kind], [why]); }
  // Background work is over and Claude is about to answer to it: that answer is not cut off, also when asked only then.
  calls.length = 0; const soon = chat({ answersSoon: true }); sessions.set('soon', soon); go('soon'); await nap(40);
  assert(!calls.length, 'not in the gap before the answer'); assert.deepEqual(whys.soon, ['answer']);
  soon.answersSoon = false; await nap(40); assert.equal(said.soon, 'now');
  // Busy after all when Claude looks: again later.
  sessions.set('late', chat({ late: true })); go('late'); await nap(60); assert.equal(said.late, 'now');
  // Called off.
  calls.length = 0; sessions.set('off', chat({ isRunning: true })); const off = go('off'); await nap(15); off(); sessions.get('off').isRunning = false; await nap(40);
  assert(!('off' in said) && !calls.length);
  // While the restart runs it can't be called off, and is not begun twice.
  calls.length = 0; let ready; const real = app.applyModelByRestart; app.applyModelByRestart = (...a) => { calls.push(a); return new Promise(r => { ready = () => r('restarted'); }); };
  sessions.set('runs', chat()); const stop = go('runs'); await nap(20); assert.equal(stop(), false); ready(); await nap(20);
  assert.equal(said.runs, 'now'); assert.equal(calls.length, 1); app.applyModelByRestart = real;
  // Without an engine there is nothing to do, and what can't be reloaded says so.
  sessions.set('cold', chat({ query: null })); go('cold'); sessions.set('far', chat({ backend: { kind: 'ssh' } })); go('far'); go('gone'); sessions.set('breaks', chat({ breaks: true })); go('breaks'); await nap(30);
  assert.equal(said.cold, 'next'); assert.match(said.far, /on this PC/); assert.match(said.gone, /not open/); assert.equal(said.breaks, 'no');
  assert(!calls.some(c => c[0] === 'cold'));

  // Chats that were there before the providers: only those on this PC with an engine that has no agents, when they are free.
  const { catchUp } = require('../plugins/Providers');
  sessions.clear(); calls.length = 0; const log = [];
  for (const [id, more] of [['old', {}], ['busy', { isRunning: true }], ['new', { cliSessionId: 'n' }], ['cold', { query: null }], ['far', { backend: { kind: 'ssh' } }]]) sessions.set(id, chat({ sessionId: id, ...more }));
  const stopAll = catchUp(app, c => c.cliSessionId === 'n', t => log.push(t)); await nap(20);
  assert.deepEqual(calls.map(c => c[0]), ['old']); assert.equal(log.length, 1); stopAll(); sessions.get('busy').isRunning = false; await nap(1200); assert.equal(calls.length, 1);

  console.log('ok');
})().catch(e => { console.error(e); process.exitCode = 1; });
