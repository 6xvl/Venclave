// What a crew does reaches Venclave and stays there, and a crew never waits for that.
const assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), http = require('http'), childProcess = require('child_process');
const read = fs.readFileSync;
fs.readFileSync = (file, ...rest) => /page[\\/]map\.js$/.test(String(file)) && !fs.existsSync(file) ? '' : read(file, ...rest);   // the map's page is written apart
const plugin = require('../plugins/Bots').plugin();
const { register } = require('../plugins/Bots/crew/hooks/crew.ts');
const { crews } = require('../plugins/Bots/core/crews');
process.mainModule ??= module;
const userDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'crewmap-'));
const root = path.join(userDir, 'data', 'BotsCrew'), store = path.join(userDir, 'data', 'Bots', 'crews');
const spawn = childProcess.spawn;
const pause = ms => new Promise(go => setTimeout(go, ms));
const until = async (what, fits, ms = 1500) => {
  for (const end = Date.now() + ms; ; await pause(10)) {
    const got = what();
    if (got && fits(got)) return got;
    assert(Date.now() < end, 'not reported in time: ' + JSON.stringify(got));
  }
};
const saved = chat => () => { try { return JSON.parse(read(path.join(store, chat + '.json'), 'utf8')); } catch {} };

const windowOf = pushed => {
  let waiting;
  const asked = [];
  return { pushed, ask: command => { if (waiting) { waiting(command); waiting = null; } else asked.push(command); },
    isDestroyed: () => false, getURL: () => 'https://claude.ai/', on() {}, once() {}, removeListener() {}, isFocused: () => true,
    executeJavaScript: code => code.length < 200 && code.includes('.next()') ? new Promise(go => { if (asked.length) go(asked.shift()); else waiting = go; }) : (pushed.push(code), Promise.resolve()) };
};
const pushed = [], others = [], window = windowOf(pushed), other = windowOf(others), went = [];
// What a window was last given, as the page's take gets it.
const given = code => JSON.parse('[' + code.slice(code.indexOf('take(') + 5, code.lastIndexOf(') : undefined')) + ']');
const chats = new Map([['local_one', { cliSessionId: 's1', title: 'Map\nwork', query: { reloadPlugins: async () => {} } }]]);
const electron = {
  MessageChannelMain: class { constructor() { this.port1 = new (class Port { postMessage() {} close() {} })(); this.port2 = this.port1; } },
  app: { on() {}, once() {}, removeListener() {} }, webContents: { getAllWebContents: () => [window, other] },
};
const ctx = on => ({ userDir, electron, log() {}, pluginDir: path.join(__dirname, '../plugins/Bots'), venclave: { setting: key => key === 'crews' ? on : undefined, notice: async () => {} },
  modules: { app: { exports: { claudeCodeSessionManager: { sessions: chats } } }, nav: { exports: { Navigation: { getDispatcher: wc => ({ dispatchNavigate: to => went.push([wc, to]) }) } } } } });

// One chat's engine with the crew plugin in it. `over` stands in for parts of the engine.
async function engine(session, over = {}) {
  const hooks = new Map(), sent = [], tool = 'mcp__venclave-crew__board';
  register((event, filter, run) => { hooks.set(event, run ?? filter); return { catch() {} }; });
  const $ = {
    plugin: { root }, session: { id: async () => session }, fs: { read: async file => read(file, 'utf8') },
    http: { fetch: async (url, init) => { sent.push(JSON.parse(init.body)); const res = await fetch(url, init); return { ok: res.ok, text: await res.text() }; } },
    clock: { sleep: ms => pause(ms), after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } },
    tool: { register: async () => ({ tool }) }, agent: { list: async () => [] }, ...over,
  };
  const run = (event, e, core = v => v) => hooks.get(event)($, e, Object.assign(core, { signal: new AbortController().signal, budget: { remainingMs: 1000 } }));
  await run('session.start', {});
  return {
    sent,
    start: (agentId, name, list, more = {}) => run('agent.spawn', { prompt: `Crew: ${list}\nDo it`, name, description: name + ' part', subagentType: 'general-purpose', ...more }, () => ({ agentId, model: more.resolved ?? 'claude-sonnet-5-6' })),
    call: (agentId, action, args) => run('tool.run', { tool, agentId, do: action, ...args }),
    finish: (agentId, reason = 'answer') => run('turn.complete', { agentId, reason }),
    begin: () => run('turn.start', {}),
    step: async (agentId, index = 0) => { for await (const chunk of run('turn.step', { agentId, index }, async function* () {})) assert.fail(chunk); },
  };
}

async function test() { try {
  childProcess.spawn = () => {};
  await plugin.start(ctx(true));
  assert(fs.existsSync(path.join(root, 'bridge.json')) && fs.existsSync(path.join(root, 'hooks/crew.ts')));
  assert(!fs.existsSync(path.join(__dirname, '../plugins/Bots/crew/bridge.json')), 'nothing is written into the plugin');

  // A snapshot after each kind of change.
  let gone = [];
  const one = await engine('s1', { agent: { list: async () => gone } }), at = saved('s1');
  await one.start('p', 'parser', 'parser, reviewer, late', { resolved: 'claude-opus-5-5' });
  let now = await until(at, s => s.members.length === 3);
  assert.deepEqual(now.members.map(m => [m.name, m.state, m.ai, m.parent]), [['parser', 'working', 'Claude Opus', null], ['reviewer', 'expected', '', null], ['late', 'expected', '', null]]);
  assert.equal(now.members[0].now, 'parser part'); assert(now.members[0].since > 0); assert.equal(now.lead.state, 'working');
  await one.start('r', 'reviewer', 'parser, reviewer', { parentAgentId: 'p', subagentType: 'providers:codex', prompt: 'model: gpt-x\nDo it' });
  await one.start('r', 'reviewer', 'parser, reviewer', { parentAgentId: 'p' });
  now = await until(at, s => s.members[1].id === 'r' && s.members[1].state === 'working');
  assert.equal(now.members[1].parent, 'p');
  await one.call('p', 'post', { finding: 'broken', failed: true, about: 'a.js', proof: 'exit 1' });
  now = await until(at, s => s.findings.length === 1);
  assert.deepEqual({ ...now.findings[0], at: 0 }, { n: 1, by: 'p', name: 'parser', kind: 'failed', about: 'a.js', text: 'broken\nProof: exit 1', at: 0 });
  await one.call(undefined, 'need', { task: 'dates' });
  now = await until(at, s => s.jobs.length === 1);
  assert.deepEqual(now.jobs, [{ id: 1, task: 'dates', owner: null }]); assert.equal(now.findings[1].kind, 'job'); assert.equal(now.findings[1].by, '');
  await one.call('p', 'claim', { task: '1' });
  now = await until(at, s => s.jobs[0].owner === 'p'); assert.equal(now.members[0].now, 'dates');
  await one.call(undefined, 'claim', { task: 'merge' });
  now = await until(at, s => s.jobs.length === 2); assert.equal(now.jobs[1].owner, ''); assert.equal(now.lead.now, 'merge');
  await one.call('p', 'done', { task: '1', notes: 'ok' });
  await until(at, s => s.jobs.length === 1 && s.findings.at(-1).kind === 'handover');
  await one.call('r', 'post', { finding: 'seen' }); await one.call('r', 'look');
  const waiting = one.call('r', 'look');
  await until(at, s => s.members[1].state === 'waiting');
  await one.call('p', 'post', { finding: 'wake' }); await waiting;
  await until(at, s => s.members[1].state === 'working');
  await one.finish(undefined); await until(at, s => s.lead.state === 'waiting');
  await one.finish('p'); await one.finish('r', 'error');
  await until(at, s => s.members[0].state === 'done' && s.members[1].state === 'failed' && s.lead.state === 'done');
  await one.finish('p', 'aborted'); await until(at, s => s.members[0].state === 'stopped');
  await one.begin(); await until(at, s => s.lead.state === 'working');

  // A helper woken by SendMessage works again, without a board call, and the board itself says the same as before.
  await one.step('p'); await until(at, s => s.members[0].state === 'working' && s.lead.state === 'working');
  await one.finish(undefined); await until(at, s => s.lead.state === 'waiting');
  assert.match((await one.call(undefined, 'need', { task: 'see' })).result, /parser, stopped/);
  await one.finish('p'); await until(at, s => s.members[0].state === 'done');
  // A killed one, as the engine's list of agents tells it.
  await one.step('p'); gone = [{ id: 'p', status: 'killed' }]; await one.begin();
  await until(at, s => s.members[0].state === 'stopped');
  gone = [];
  await one.begin(); await until(at, s => s.members[0].state === 'working');

  // Every window gets the short list; the whole crew goes only to who shows that chat.
  const last = list => list.length && given(list.at(-1));
  const summary = await until(() => last(pushed), ([now]) => now.crews?.[0]?.working === 1);
  assert.deepEqual({ ...summary[0].crews[0], at: 0 }, { chat: 's1', title: 'Map work', live: true, at: 0, members: 3, working: 1 });
  assert(!pushed.concat(others).some(c => c.includes('"findings"')));
  window.ask({ n: 1, do: 'crew', id: 's1' });
  const answer = await until(() => last(pushed), ([, a]) => a?.n === 1);
  assert.deepEqual(Object.keys(answer[0]), ['crews', 'crew']);
  assert.equal(answer[0].crew.title, 'Map work'); assert.equal(answer[0].crew.members[0].state, 'working'); assert(answer[0].crew.findings.length);
  others.length = 0;
  await one.call('p', 'post', { finding: 'shown here' });
  const change = await until(() => last(pushed), ([now]) => now.crew?.findings.at(-1).text === 'shown here');
  assert.deepEqual(Object.keys(change[0]), ['crews', 'crew']);
  await until(() => others, all => all.length);
  assert(others.every(c => Object.keys(given(c)[0]).join() === 'crews'), 'the other window shows no chat');

  // An engine that is gone leaves nobody working.
  chats.get('local_one').query = null;
  const ended = await until(() => last(pushed), ([now]) => now.crew?.live === false);
  assert.equal(ended[0].crew.members[0].state, 'stopped'); assert.equal(ended[0].crews[0].working, 0); assert.equal(at().members[0].state, 'working');
  window.ask({ n: 2, do: 'crew', id: '' });
  assert.equal((await until(() => last(pushed), ([, a]) => a?.n === 2))[0].crew, null);
  pushed.length = 0;
  await one.call('p', 'post', { finding: 'unshown' });
  await until(() => pushed, all => all.length);
  assert(pushed.every(c => !c.includes('"findings"')));

  // Opening a chat, by the crew's id; one nobody knows does nothing.
  other.ask({ n: 3, do: 'chat', id: 'nobody' }); other.ask({ n: 4, do: 'chat', id: 's1' });
  await until(() => went, all => all.length);
  assert.deepEqual(went.map(([wc, to]) => [wc === other, to]), [[true, '/epitaxy/local_one']]);

  // Many quick changes: few reports, and the last state arrives.
  const before = one.sent.length;
  for (let i = 0; i < 200; i++) await one.call('p', 'post', { finding: 'quick ' + i });
  await until(at, s => s.findings.at(-1).text === 'quick 199');
  assert(one.sent.length - before <= 3, `${one.sent.length - before} reports`);
  assert.equal(at().findings.length, 100); assert.equal(at().findings.at(-1).n, at().findings[0].n + 99);

  // Long findings fit by leaving out the oldest.
  for (let i = 0; i < 100; i++) await one.call('p', 'post', { finding: 'é'.repeat(3990) + i });
  await until(at, s => s.findings.at(-1).text.endsWith('é99'));
  assert(at().findings.length < 100 && fs.statSync(path.join(store, 's1.json')).size <= 512 * 1024);

  // A second chat is its own.
  const two = await engine('s2');
  await two.start('z', 'zoe', 'zoe');
  await until(saved('s2'), s => s.members[0].name === 'zoe');
  assert(!at().members.some(m => m.name === 'zoe'));

  // A report that fails loses nothing: what came meanwhile goes at once, else one later try. A retry wait is cut short here.
  const quick = { sleep: ms => pause(ms), after: (ms, fn) => { const t = setTimeout(fn, Math.min(ms, 700)); return () => clearTimeout(t); } };
  let fail, tries = 0;
  const flaky = await engine('s4', { clock: quick, http: { fetch: async (url, init) => {
    if (++tries === 1) await new Promise((_, no) => { fail = no; });
    const res = await fetch(url, init); return { ok: res.ok };
  } } });
  await flaky.start('a', 'ann', 'ann');
  await until(() => fail, Boolean);
  await flaky.call('a', 'post', { finding: 'meanwhile' });
  fail(Error('lost'));
  await until(saved('s4'), s => s.findings.at(-1)?.text === 'meanwhile');
  tries = 0;
  const once = await engine('s5', { clock: quick, http: { fetch: async (url, init) => {
    if (++tries === 1) return { ok: false };
    const res = await fetch(url, init); return { ok: res.ok };
  } } });
  await once.start('a', 'ann', 'ann');
  await until(saved('s5'), s => s.members.length === 1);
  // Off for good: one report, one more try, then nothing until something changes.
  tries = 0;
  const off5 = await engine('s6', { clock: quick, fs: { read: async () => { tries++; throw Error('ENOENT'); } } });
  await off5.start('a', 'ann', 'ann');
  await pause(2000); assert.equal(tries, 2);
  await off5.call('a', 'post', { finding: 'f' });
  await pause(2000); assert.equal(tries, 4);

  // A helper's own helper, started without a Crew line, is on the map and unknown to the board.
  const nest = await engine('s7');
  await nest.start('a', 'ann', 'ann');
  await nest.start('g', 'grand', 'x', { parentAgentId: 'a', prompt: 'Say hi' });
  await nest.start('gg', 'grander', 'x', { parentAgentId: 'g', prompt: 'Say hi' });
  await nest.start('o', 'other', 'x', { prompt: 'Not of the crew' });
  await until(saved('s7'), s => s.members.length === 3);
  assert.deepEqual(saved('s7')().members.map(m => [m.name, m.parent, m.state]), [['ann', null, 'working'], ['grand', 'a', 'working'], ['grander', 'g', 'working']]);
  assert.doesNotMatch((await nest.call('a', 'need', { task: 't' })).result, /grand/);
  await nest.finish('gg'); await nest.finish('g', 'error');
  await until(saved('s7'), s => s.members[1]?.state === 'failed' && s.members[2].state === 'done');

  // Venclave gone, slow or answering rubbish: the same words, and no waiting.
  const address = read(path.join(root, 'bridge.json'), 'utf8');
  const rubbish = http.createServer((req, res) => res.writeHead(500).end('}{'));
  await new Promise(go => rubbish.listen(0, '127.0.0.1', go));
  const never = () => new Promise(() => {}), slow = () => pause(10_000).then(() => ({ ok: true }));
  const broken = {
    none: { fs: undefined, clock: undefined },
    gone: { fs: { read: async () => { throw Error('ENOENT'); } } },
    closed: { fs: { read: async () => JSON.stringify({ port: 9, token: 'a'.repeat(64) }) } },
    rubbishFile: { fs: { read: async () => '}{' } },
    rubbishAnswer: { fs: { read: async () => JSON.stringify({ port: rubbish.address().port, token: 'a'.repeat(64) }) } },
    slowFile: { fs: { read: never } },
    slowFetch: { fs: { read: async () => address }, http: { fetch: slow } },
    hung: { fs: { read: async () => address }, http: { fetch: never }, session: { id: never } },
    throwing: { clock: { after: () => { throw Error('refused'); } } },
  };
  const words = {};
  for (const [how, over] of Object.entries(broken)) {
    const chat = await engine('x-' + how, over), said = [];
    const began = Date.now();
    await chat.start('a', 'ann', 'ann, bob');
    for (const [who, action, args] of [['a', 'post', { finding: 'f' }], [undefined, 'need', { task: 't' }], ['a', 'claim', { task: '1' }], ['a', 'done', { task: '1', notes: 'n' }]]) said.push((await chat.call(who, action, args)).result);
    await chat.finish('a');
    const took = Date.now() - began;
    assert(took < 50, `${how}: ${took} ms`);
    await pause(30);
    words[how] = said.join('|');
    assert.equal(words[how], words.none, how);
  }
  rubbish.close(); rubbish.closeAllConnections();

  // Wrong shapes are refused whole, unknown fields dropped.
  const good = saved('s2')(), { port, token } = JSON.parse(address);
  const post = async (body, route = 'crew') => (await fetch(`http://127.0.0.1:${port}/${route}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body })).status;
  const member = good.members[0];
  for (const wrong of [{ v: 2 }, { chat: '../x' }, { chat: '' }, { at: '1' }, { lead: null }, { lead: { state: 'failed', now: '' } }, { members: {} }, { members: Array(51).fill(member) },
    { members: [{ ...member, state: 'busy' }] }, { members: [{ ...member, name: 'x'.repeat(121) }] }, { members: [{ ...member, parent: undefined }] }, { jobs: [{ id: '1', task: 't', owner: null }] },
    { jobs: Array(51).fill({ id: 1, task: 't', owner: null }) }, { findings: [{ n: 1, by: '', name: '', kind: 'other', about: '', text: '', at: 1 }] }, { findings: undefined }]) {
    assert.equal(await post(JSON.stringify({ ...good, chat: 'refused', ...wrong })), 400, JSON.stringify(wrong).slice(0, 80));
  }
  for (const body of ['', 'x', 'null', '[]']) assert.equal(await post(body), 400);
  assert.equal(await post(' '.repeat(512 * 1024 + 1)), 413);
  assert(!fs.existsSync(path.join(store, 'refused.json')));
  assert.equal(await post(JSON.stringify({ ...good, chat: 'extra', secret: 1, members: [{ ...member, secret: 2 }] })), 204);
  assert(!read(path.join(store, 'extra.json'), 'utf8').includes('secret'));

  // A restart keeps the list; broken files are passed over and left alone.
  fs.writeFileSync(path.join(store, 'bad.json'), '{');
  fs.writeFileSync(path.join(store, 'huge.json'), ' '.repeat(512 * 1024 + 1));
  plugin.stop();
  assert(!fs.existsSync(path.join(root, 'bridge.json')));
  let huge = 0;
  const reading = fs.readFileSync;
  fs.readFileSync = (file, ...rest) => { if (String(file).endsWith('huge.json')) huge++; return reading(file, ...rest); };
  const kept = crews(store);
  fs.readFileSync = reading;
  assert.equal(huge, 0, 'a file too large is not read');
  assert(['s1', 's2', 'extra'].every(chat => kept.list().some(c => c.chat === chat)) && !kept.list().some(c => c.chat === 'bad'));
  assert.equal(kept.list()[0].live, false); assert.equal(kept.rev(), 0);
  pushed.length = 0;
  await plugin.start(ctx(true));
  await until(() => pushed, all => all.length);
  const three = await engine('s3');
  await three.start('n', 'new', 'new');
  const code = await until(() => pushed.find(c => c.includes('"chat":"s3"')), Boolean);
  assert(['s1', 's2', 's3'].every(chat => given(code)[0].crews.some(c => c.chat === chat)));

  // At most 30 chats, the oldest go.
  for (let i = 0; i < 35; i++) assert(kept.take(JSON.stringify({ ...good, chat: 'n' + i, at: good.at + i + 1 })));
  assert.equal(kept.list().length, 30); assert.equal(kept.rev(), 35);
  assert(!fs.existsSync(path.join(store, 's1.json')) && fs.existsSync(path.join(store, 'n34.json')) && fs.existsSync(path.join(store, 'bad.json')));

  // With Crews off nothing of this is there.
  plugin.stop(); fs.rmSync(path.join(userDir, 'data'), { recursive: true, force: true }); pushed.length = 0;
  const Sets = global.Set;
  let compared = 0;
  global.Set = class extends Sets { constructor(all) { super(all); if (/Bots[\\/]index\.js/.test(new Error().stack.split('\n')[2])) compared++; } };
  await plugin.start(ctx(false));
  await pause(700);
  global.Set = Sets;
  assert.equal(compared, 0, 'no crews are compared');
  await until(() => pushed, all => all.length);
  assert(!fs.existsSync(root) && !pushed.some(c => c.includes('"crews":')));
  const off = JSON.parse(read(path.join(userDir, 'data/Bots/bridge.json'), 'utf8'));
  assert.equal((await fetch(`http://127.0.0.1:${off.port}/crew`, { method: 'POST', headers: { authorization: `Bearer ${off.token}` }, body: JSON.stringify(good) })).status, 404);
  console.log('crews report ok');
} finally { plugin.stop(); childProcess.spawn = spawn; fs.rmSync(userDir, { recursive: true, force: true }); } }
test().then(() => process.exit(), err => { console.error(err); process.exit(1); });
