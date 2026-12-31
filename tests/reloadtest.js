// The reload of one chat on stand-ins shaped like Claude's manager: node tests/reloadtest.js
const assert = require('assert');
const { manager, reload } = require('../plugins/_core/Claude/App/chats');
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
  const logs = [], queue = require('../plugins/_core/Notices/queue'), now = Date.now;
  const open = 'https://claude.ai/epitaxy/local_abc';
  let started = false, loading = false, url = open, time = 0;
  const wc = { getURL: () => url, isLoadingMainFrame: () => loading };
  const ctx = { log: line => logs.push(line), electron: { app: { isReady: () => started, getVersion: () => '42' }, webContents: { getAllWebContents: () => [wc] } } };
  globalThis.__claudePlugins = { dir: require('path').join(__dirname, '../plugins'), entries: new Map([['Notices', { started: true }]]) };
  Date.now = () => time;
  const cache = {}, check = () => { time += 30000; manager(cache, ctx); };
  check(); check();
  started = true; url = 'https://claude.ai/login'; check(); check();
  url = open; loading = true; check(); check();
  loading = false; check();
  cache.bad = { get exports() { throw Error(); } };
  cache.last = { exports: { claudeCodeSessionManager: app } }; check();
  delete cache.last; check();
  assert.deepEqual(logs, []);
  check(); check();
  Date.now = now; delete globalThis.__claudePlugins;
  assert.equal(logs.length, 1); assert.match(logs[0], /Claude 42.*list of chats.*Reload/);
  assert.equal(queue.visible().filter(n => n.slot === 'claude' && /Inbox/.test(n.text)).length, 1);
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

  // What a plugin has for chats comes to those that are open, while they run. Nothing is started anew that can take it.
  const { give } = require('../plugins/_core/Claude/App/chats');
  sessions.clear(); calls.length = 0; const got = [], busyTimes = { back: 2 };
  const engine = (id, within = 0) => ({ async reloadPlugins(how) {
    assert.equal(within++, 0, 'one at a time'); await nap(3); within--;
    assert.equal(how.refuseIfBusy, true); if (busyTimes[id]-- > 0) throw Object.assign(new Error('busy'), { errorCode: 'reload_plugins_busy' });
    if (id === 'cannot') throw new Error('disabled'); got.push(id + ' ' + how.addPlugins.map(a => a.type + ':' + a.path));
  } });
  const add = (id, more) => sessions.set(id, chat({ query: engine(id), ...more }));
  add('back', { background: true }); add('cannot'); add('far', { backend: { kind: 'ssh' } }); add('shut', { isArchived: true }); sessions.set('cold', chat({ query: null })); sessions.set('old', chat());
  let there = false; const end = give(() => there && app, 'A', { every: 5 }), end2 = give(() => app, 'B', { every: 5 });
  await nap(80); there = true; await nap(150);
  assert.deepEqual(got.sort(), ['back local:A', 'back local:B'], 'also with work in the background, and when the app comes later');
  assert.deepEqual([...new Set(calls.map(c => c[0]))].sort(), ['cannot', 'old'], 'only what can\'t take it starts anew');
  end(); end2(); got.length = 0; busyTimes.back = 3; const stopped = give(() => app, 'C', { every: 20 }); await nap(10); stopped(); await nap(120); assert.deepEqual(got, [], 'called off');
  busyTimes.back = 1; give(() => app, 'D', { every: 20 }); await nap(8); sessions.get('back').query = engine('next'); await nap(100); assert(!got.length, 'a new engine has it already');
  // An engine that can't take it waits for its background work: a new one meanwhile, or the end of the plugin, ends that.
  for (const end of ['new engine', 'stop', 'stop in the restart']) {
    sessions.clear(); calls.length = 0; add('cannot', { background: end !== 'stop in the restart', late: true });
    const apply = app.applyModelByRestart; if (end === 'stop in the restart') app.applyModelByRestart = async (...a) => { await nap(20); return apply(...a); };
    const over = give(() => app, 'E', { every: 5 }); await nap(15);
    if (end === 'new engine') sessions.get('cannot').query = engine('next'); else over();
    sessions.get('cannot').background = false; await nap(80); app.applyModelByRestart = apply;
    assert.equal(calls.length, end === 'stop in the restart' ? 1 : 0, end); over();
  }

  console.log('ok');
})().catch(e => { console.error(e); process.exitCode = 1; });
