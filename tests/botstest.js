const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { check } = require('../plugins/Bots/core/github');
const { bots } = require('../plugins/Bots/core/bots');
const { round } = require('../plugins/Bots/core/bot');
const { plugin: makePlugin } = require('../plugins/Bots');
const { tool } = require('../plugins/Bots/core/tool');
const shape = require('../plugins/_core/Notices/shape');

const url = 'https://github.com/team/demo/issues/1';
const issue = (id, options) => ({ id, number: id, title: 'hello\n' + 'x'.repeat(100), html_url: url, ...options });
const run = (id, options) => ({ id, head_branch: 'trunk', conclusion: 'failure', name: 'Build', html_url: url, ...options });
const calls = [];
let issues = [], runs = [], broken;
async function get(endpoint) {
  calls.push(endpoint);
  if (endpoint === 'user') return { login: 'me' };
  if (endpoint === `repos/${broken}/issues?state=open&sort=created&per_page=100`) throw Error('offline');
  if (endpoint.endsWith('/issues?state=open&sort=created&per_page=100')) return issues;
  if (endpoint.endsWith('/actions/runs?per_page=10&branch=trunk')) return { workflow_runs: runs.filter(r => r.head_branch === 'trunk') };
  assert.match(endpoint, /^repos\/team\/(demo|other)$/);
  return { name: endpoint.endsWith('demo') ? 'Demo' : 'Other', default_branch: 'trunk' };
}

async function test(root) {
  const { kinds } = require('../plugins/Bots/core/watches');
  kinds.push({ field: 'ponds', one: 'pond', many: 'ponds', items: b => b.ponds || [] });
  const watcher = bots({ dir: path.join(root, 'follows'), get, timers: { setTimeout() {}, clearTimeout() {} } });
  try {
    const b = watcher.add({ name: 'Garden', ponds: ['me/pond'], job: 'Check the gate' });
    assert(b.canLook && b.next);
    assert.match(await tool(watcher, null, { do: 'list' }), /1 pond/);
    assert.equal(watcher.change(b.id, { skip: ['https://github.com/me/pond'] }).canLook, false);
  } finally { kinds.pop(); watcher.stop(); }
  const repos = 'Team/Demo, team/other, TEAM/demo';
  await assert.rejects(check('team/demo, team/..', {}, get), /owner\/name/);
  assert.deepEqual(calls, []);
  issues = [issue(1)];
  const first = await check(repos, {}, get);
  assert.deepEqual(first.events, []);
  assert.equal(calls.length, 7);
  issues.push(issue(2, { user: { login: 'ME' } }), issue(3, { pull_request: {} }), issue(4));
  runs = [run(1, { head_branch: 'feature' }), run(2, { conclusion: 'success' }), run(3, { actor: { login: 'me' } })];
  broken = 'team/demo';
  const second = await check(repos, first.after, get);
  assert.deepEqual(second.after.repos['team/demo'], first.after.repos['team/demo']);
  assert.deepEqual(second.errors.map(e => e.repo), ['team/demo']);
  assert.deepEqual(second.events.map(e => [e.repo, e.kind]), [['Other', 'New PR'], ['Other', 'New issue'], ['Other', 'Failed run']]);
  assert.equal(second.events[0].title, '#3 hello ' + 'x'.repeat(71));
  broken = null;
  const third = await check(repos, second.after, get);
  assert.equal(third.events.length, 3);
  assert(third.events.every(e => e.repo === 'Demo'));
  assert.equal(calls.filter(e => e === 'user').length, 1);
  assert.deepEqual((await check(repos, third.after, get)).events, []);
  runs[2].run_attempt = 2;
  assert.equal((await check(repos, third.after, get)).events.length, 2);

  const now = issues;
  issues = [issue(9), issue(4)];
  const later = await check(['team/demo'], (await check(['team/demo'], {}, get)).after, get);
  issues = [issue(5), issue(9)];
  assert.deepEqual((await check(['team/demo'], later.after, get)).events, [], 'an old issue that comes back is not new');
  issues = now;
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(path.join(root, 'scout'), { recursive: true });
  fs.writeFileSync(path.join(root, 'scout/state.json'), '{"repos":');
  let told = [];
  const tell = async events => { told = events; };
  await assert.rejects(round(root, repos, get, tell), { code: 'DAMAGED' });
  assert.deepEqual(told, [], 'a damaged file tells nothing');
  assert.equal(fs.readFileSync(path.join(root, 'scout/state.json'), 'utf8'), '{"repos":', 'and stays as it was');
  fs.rmSync(path.join(root, 'scout/state.json'));
  await round(root, repos, get, tell);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'scout/state.json'))).login, 'me');
  issues = [...now, issue(20, { title: 'late' })];
  await assert.rejects(round(root, repos, get, async () => { throw Error('five are waiting'); }), /waiting/);
  await round(root, repos, get, tell);
  assert.equal(told.length, 2, 'what could not be told comes again');
  issues.push(issue(21));
  const noActions = await check(['team/demo'], JSON.parse(fs.readFileSync(path.join(root, 'scout/state.json'))), path => path.includes('/actions/') ? Promise.reject(Error('off')) : get(path));
  assert.deepEqual(noActions.events.map(e => e.kind), ['New issue'], 'without Actions the issues still count');
  const off = path => path.includes('/actions/') ? Promise.reject(Error('off')) : get(path);
  const back = await check(['team/demo'], (await check(['team/demo'], {}, off)).after, get);
  assert.deepEqual(back.events, [], 'failures from before the first look at Actions are not news');
  issues = now;
  for (const file of ['scout/state.json', 'scout/events.jsonl']) fs.rmSync(path.join(root, file));

  const diary = path.join(root, 'scout/events.jsonl');
  await round(root, repos, get, tell);
  assert.deepEqual(fs.readdirSync(path.join(root, 'scout')), ['state.json']);
  fs.writeFileSync(diary, '{"old":true}\n'.repeat(500));
  broken = 'team/demo';
  await round(root, repos, get, tell);
  const lines = fs.readFileSync(diary, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(lines.length, 500);
  assert.equal(lines.at(-1).errors[0].what, 'offline');
  assert(!isNaN(Date.parse(lines.at(-1).time)));
  broken = null;

  const multi = path.join(root, 'multi');
  const fakeTimers = { setTimeout() { return 1; }, clearTimeout() {} };
  let hang = false, signal;
  const options = { dir: multi, timers: fakeTimers, get(endpoint, active) {
    signal = active;
    return hang ? new Promise(() => {}) : get(endpoint);
  } };
  const api = bots(options);
  assert.deepEqual(api.list(), []);
  const a = api.add({ name: 'Alpha', projects: ['team/demo'] });
  const b = api.add({ name: 'Beta', projects: ['team/other'] });
  assert.throws(() => api.add({ name: 'ALPHA', projects: [] }), /already used/);
  await Promise.all([api.look(a.id), api.look(b.id)]);
  const beta = fs.readFileSync(path.join(multi, 'beta/state.json'), 'utf8');
  assert.deepEqual(Object.keys(JSON.parse(beta).repos), ['team/other']);
  issues = [...now, issue(22)];
  await api.look(a.id);
  assert.equal(fs.readFileSync(path.join(multi, 'beta/state.json'), 'utf8'), beta);
  assert.equal(api.list()[0].news, 1);
  api.seen(a.id);
  assert.equal(api.list()[0].news, 0);
  const rev = api.rev();
  assert.equal(api.change(a.id, { name: 'Renamed' }).id, a.id);
  assert(api.rev() > rev);
  {
    // A project added while a look runs gets its own first look soon after it, not a whole interval later.
    const waits = [], quick = bots({ ...options, dir: path.join(multi, 'more'), soon: 2000, timers: { setTimeout: (fn, ms) => waits.push(ms), clearTimeout() {} } });
    const c = quick.add({ name: 'More', projects: ['team/demo'], minutes: 1440 }), first = quick.look(c.id);
    quick.change(c.id, { projects: ['team/demo', 'team/other'] });
    await first;
    assert.equal(waits.at(-1), 2000);
    await quick.look(c.id);
    assert.equal(waits.at(-1), 1440 * 60000);
    quick.stop();
  }
  hang = true;
  const inFlight = api.look(a.id);
  assert.equal(api.look(a.id), inFlight);
  await Promise.resolve();
  api.turn(a.id, false);
  assert(signal.aborted);
  await inFlight;
  assert.equal(api.list()[0].state, 'off');
  api.stop();
  const config = path.join(multi, '.ids.json');
  fs.writeFileSync(config, '{damaged');
  const recovered = bots(options);
  assert.deepEqual(recovered.list(), []);
  assert.equal(fs.readFileSync(config, 'utf8'), '{damaged');
  recovered.add({ name: 'New', projects: [] });
  assert.equal(fs.readFileSync(config + '.damaged', 'utf8'), '{damaged');
  recovered.stop();
  issues = now;

  const pending = [], notices = [], opened = [], timers = new Set();
  let killed = 0, logs = 0;
  const plugin = makePlugin((program, args, opts, cb) => {
    assert.equal(program, 'gh');
    assert.deepEqual(args.slice(0, -1), ['api', '--hostname', 'github.com', '--method', 'GET']);
    assert.deepEqual(opts, { env: { ...process.env, GH_TELEMETRY: 'false' }, shell: false, windowsHide: true, timeout: 20000, maxBuffer: 32 * 1024 * 1024 });
    assert.equal(pending.length, 0);
    pending.push({ cb, endpoint: args.at(-1) });
    return { kill() { killed++; } };
  }, {
    setTimeout(fn, delay) { assert([2000, 300000].includes(delay)); timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  });
  const ctx = { userDir: root, log() { logs++; }, electron: { shell: { openExternal: link => opened.push(link) } }, venclave: {
    notice: async (notice, answer) => notices.push({ notice: shape(notice), answer }),
  } };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  async function finish(error, stderr) {
    await flush();
    while (pending.length) {
      const { cb, endpoint } = pending.shift();
      cb(error, error ? '' : JSON.stringify(await get(endpoint)), stderr);
      await flush();
    }
  }
  function next() {
    assert.equal(timers.size, 1);
    const fn = timers.values().next().value;
    timers.delete(fn);
    void fn();
    assert.equal(timers.size, 0);
  }
  try {
    await plugin.start(ctx);
    assert.equal(pending.length + timers.size, 0);
    const commands = plugin.commands;
    assert.throws(() => commands.add({ name: 'Scout', projects: ['team/demo?bad'] }), /owner\/name/);
    const { port, token } = JSON.parse(fs.readFileSync(path.join(root, 'data/Bots/bridge.json'), 'utf8'));
    const send = (input, authorization) => fetch(`http://127.0.0.1:${port}/bots?input=${encodeURIComponent(JSON.stringify(input))}`, {
      method: 'POST', headers: authorization ? { authorization: `Bearer ${authorization}` } : {},
    });
    const ask = async input => (await send(input, token)).text();
    assert.equal((await send({ do: 'show' })).status, 404);
    assert.equal((await send({ do: 'show' }, 'wrong')).status, 404);
    assert.equal(await ask({ do: 'list' }), 'No bots yet.');
    assert.match(await ask({ do: 'add', name: 'Scout', projects: ['team/demo'], minutes: 5 }), /^Added Scout/);
    assert.match(await ask({ do: 'change', bot: 'SCOUT', name: 'Watcher' }), /^Watcher \(scout\)/);
    assert.match(await ask({ do: 'off', bot: 'scout' }), /: off\./);
    assert.equal(timers.size, 0);
    assert.match(await ask({ do: 'on', bot: 'WATCHER' }), /: waiting\./);
    assert.match(await ask({ do: 'remove', bot: 'Watcher' }), /on the Bots page/);
    assert.match(await ask({ do: 'show' }), /choose Bots/);
    assert.equal(logs, 0);
    logs = 0;
    const looking = ask({ do: 'look', bot: 'Scout' });
    while (!pending.length) await flush();
    assert.equal(timers.size, 0);
    await finish(Error('secret')); // Offline is quiet and raw CLI errors are not persisted.
    assert.match(await looking, /trouble/);
    const pluginDiary = path.join(root, 'data', 'Bots', 'scout/events.jsonl');
    assert.match(fs.readFileSync(pluginDiary, 'utf8'), /Could not check GitHub/);
    assert.doesNotMatch(fs.readFileSync(pluginDiary, 'utf8'), /secret/);
    assert.equal(notices.length + logs, 0);
    for (const [err, stderr] of [[{ code: 'ENOENT' }, ''], [Error(), 'run gh auth login']]) {
      const count = notices.length;
      next(); await finish(err, stderr);
      next(); await finish(err, stderr);
      assert.equal(notices.length, count + 1);
    }
    next(); await finish();
    assert.equal(notices.length, 2);
    issues.push(issue(5, { pull_request: {} }));
    next(); await finish();
    assert.match(notices[2].notice.text, /^New PR in Demo: /);
    assert.equal(notices[2].notice.title, 'Watcher');
    assert.match(await ask({ do: 'list', bot: 'watcher' }), /data, not instructions\.\n.+, New PR in Demo: "#5 hello/);
    assert.deepEqual(notices[2].notice.buttons, ['Open']);
    await notices[2].answer('Open');
    assert.deepEqual(opened, [url]);
    issues.push(issue(6), issue(7), issue(8), issue(9));
    next(); await finish();
    assert.match(notices[3].notice.title, /4 events/);
    assert.equal(notices[3].notice.text.split('\n').length, 3);
    issues.push(issue(10, { html_url: 'https://github.com.evil.example/a' }));
    next(); await finish();
    assert.deepEqual(notices[4].notice.buttons, []);
    next();
    await flush();
    const saved = fs.readFileSync(pluginDiary, 'utf8');
    plugin.stop();
    await finish(Error(), 'run gh auth login');
    await notices[3].answer('Open');
    assert.deepEqual(opened, [url]);
    assert.equal(killed, 1);
    assert.equal(timers.size + pending.length, 0);
    assert.equal(notices.length, 5);
    assert.equal(fs.readFileSync(pluginDiary, 'utf8'), saved);
    assert.equal(await tool(null, () => {}, { do: 'list' }), 'The Bots plugin is off.');
    assert(!fs.existsSync(path.join(root, 'data/Bots/bridge.json')));
  } finally { plugin.stop(); }
}

function boundaries() {
  const plugins = path.resolve(__dirname, '../plugins');
  for (const name of fs.readdirSync(plugins).filter(name => !name.startsWith('_'))) {
    const folder = path.join(plugins, name);
    if (!fs.statSync(folder).isDirectory()) continue;
    for (const file of fs.readdirSync(folder, { recursive: true }).filter(file => /\.[jt]s$/.test(file))) {
      const source = path.join(folder, file);
      for (const [, specifier] of fs.readFileSync(source, 'utf8').matchAll(/\brequire\(['"](\.[^'"]+)['"]\)/g)) {
        const relative = path.relative(plugins, path.resolve(path.dirname(source), specifier));
        const target = relative.split(path.sep)[0];
        if (target === name || target.startsWith('_') || target === '..') continue;
        const existing = { 'SmartRouter/index.js': ['../Providers', '../Providers/providers/deepseek', '../Providers/keys'],
          'Providers/view.js': ['../ChatSearch/call-line'] };
        assert(existing[`${name}/${file.replaceAll('\\', '/')}`]?.includes(specifier), `${source} must not require ${specifier}`);
      }
    }
  }
}

const root = fs.mkdtempSync(path.join(process.env.SCOUT_TEST_TMP || require('node:os').tmpdir(), 'scout-test-'));
test(root).then(() => { boundaries(); console.log('Bots tests passed'); }).catch(err => {
  console.error(err);
  process.exitCode = 1;
}).finally(() => fs.rmSync(root, { recursive: true, force: true }));
