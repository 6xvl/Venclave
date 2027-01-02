const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { choose } = require('../plugins/SmartRouter/choose');
const { wallet, reader, claude, planReader, codexWindows, codexLimits, loaded, gpuReady } = require('../plugins/SmartRouter/limits');
const router = require('../plugins/SmartRouter'), { advise, sources, receipts, currentChatModel } = router;
const { register } = require('../plugins/SmartRouter/engine/hooks/router.ts');
const models = ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6-luna'];
const usage = (id, used, label = '5-hour limit') => ({ id, ready: true, windows: [{ used, label }] });
const limits = (a, b, ready = false) => [usage('claude', a), { ...usage('codex', b), models }, { id: 'local', ready, model: 'Qwen' }, { id: 'deepseek', ready: true }];
const pick = (data, size = 'medium', job = 'code', shares) => choose({ limits: data, size, job, shares, fresh: true });

(async () => {
  const regressions = [
    async () => {
      let walletReady = true;
      const read = reader({ claude: () => usage('claude', 20), codex: () => usage('codex', 5), deepseek: () => ({ ready: walletReady }) });
      await read(); walletReady = false;
      const result = await advise('medium', 'code', read, { deepseek: 100 }, () => [{ id: 'deepseek', model: 'deepseek-flash' }, { id: 'codex', model: models[0], models }]);
      assert.doesNotMatch(result, /(?:Best:|next:) providers:deepseek/);
    },
    async () => {
      let now = 0, failed = false, attempts = 0;
      const clock = Date.now;
      Date.now = () => now;
      try {
        const reset = new Date(240000).toISOString();
        const read = reader({ claude: () => usage('claude', 20), codex: () => {
          attempts++;
          if (failed) throw Error();
          return { ready: true, windows: codexWindows({ primary: { usedPercent: 10, windowDurationMins: 10080, resetsAt: reset } }) };
        } });
        const inventory = () => [{ id: 'codex', model: models[0], models }];
        await read(); failed = true; now = 180000;
        const answer = await advise('medium', 'code', read, {}, inventory);
        assert.match(answer, /Codex: weekly 10%.*3 min old/);
        assert.match(answer, /Best: providers:codex/);
        const stale = await read(true);
        assert.equal(attempts, 2);
        assert.notEqual(pick([...stale, limits(0, 0)[3]], 'medium', 'code', { deepseek: 100 }).best.agent, 'providers:deepseek');
        now = 240000; assert.equal((await read())[1].ready, false);
        failed = false; now = 255000; await read();
        failed = true; now = 855001; assert.equal((await read())[1].ready, false);
      } finally { Date.now = clock; }
    },
    async () => {
      const signal = new AbortController().signal, secret = 'mock-wallet-secret', unknown = 'balance unknown; paid';
      const balance = (currency, total_balance) => ({ currency, total_balance, granted_balance: '0.00', topped_up_balance: total_balance });
      const response = (balance_infos, is_available = true) => ({ is_available, balance_infos });
      const ask = (payload, available = true) => wallet(signal, {
        connected: true, key: () => secret,
        get: async (url, options) => {
          assert.equal(url, 'https://api.deepseek.com/user/balance');
          assert(options.headers.Authorization === `Bearer ${secret}`);
          assert.equal(options.redirect, 'error');
          assert.equal(options.signal, signal);
          return { ok: available, json: async () => payload };
        },
      });
      const good = await ask(response([balance('USD', '4.12'), balance('CNY', '10.00')]));
      assert.equal(good.why, '4.12 USD left, 10.00 CNY left (paid)');
      assert.equal(good.ready, true);
      assert.equal((await ask(response([balance('USD', '4.12')], false))).ready, false);
      assert.equal((await ask(response([balance('USD', '0.00')]))).ready, false);
      for (const bad of [null, response([], 'true'), response(null), response([balance(secret, '4.12')]), response([balance('USD', 4.12)]), response([{ ...balance('USD', '4.12'), granted_balance: secret }]), response([{ ...balance('USD', '4.12'), topped_up_balance: null }])]) {
        assert.equal((await ask(bad)).why, unknown);
      }
      assert.equal((await ask(response([]), false)).why, unknown);
      assert.equal((await wallet(signal, { connected: false, key: () => assert.fail('key read'), get: () => assert.fail('network request') })).why, 'not connected; paid');
      assert.equal((await wallet(signal, { connected: true, key: () => secret, get: () => { throw Error(secret); } })).why, unknown);
      assert(!JSON.stringify(good).includes(secret));
      const data = limits(20, 5);
      data[3] = { id: 'deepseek', ...good };
      assert.match(pick(data, 'medium', 'code', { deepseek: 100 }).why, /costs real money.*4.12 USD left.*10.00 CNY left/);
      for (const payload of [response([balance('USD', '4.12')], false), response([balance('USD', '0.00')]), null]) {
        data[3] = { id: 'deepseek', ...await ask(payload) };
        const result = pick(data, 'medium', 'code', { deepseek: 100 });
        assert(![result.best, result.next].some(route => route?.agent === 'providers:deepseek'));
      }
      let now = 0, calls = 0;
      const clock = Date.now;
      Date.now = () => now;
      try {
        const read = reader({ deepseek: () => { calls++; return good; } });
        await read(); now = 14999; await read(); assert.equal(calls, 1);
        now = 15000; await read(); assert.equal(calls, 2);
      } finally { Date.now = clock; }
    },
    async () => {
      let now = 0, codex = 5;
      const clock = Date.now;
      Date.now = () => now;
      try {
        const ask = reader({ claude: () => usage('claude', 81), codex: () => usage('codex', codex), deepseek: () => ({}) });
        const inventory = () => [{ id: 'deepseek', model: 'deepseek-flash' }, { id: 'codex', model: models[0], models }];
        await ask();
        codex = 91; now = 1;
        const answer = await advise('medium', 'code', ask, { deepseek: 100 }, inventory);
        assert.match(answer, /tell the user and wait/);
        assert.doesNotMatch(answer, /Best: providers:deepseek/);
        codex = 5; now = 15001;
        assert.equal((await ask())[1].windows[0].used, 5);
      } finally { Date.now = clock; }
    },
    () => {
      const data = limits(20, 5);
      data[0].windows = [];
      const answer = choose({ limits: data, size: 'medium', job: 'code', shares: { deepseek: 100 }, fresh: true });
      assert.notEqual(answer.best?.agent, 'providers:deepseek');
      assert.match(answer.why, /tell the user/);
    },
    () => {
      for (const gate of [{ ordinaryUsageAllowed: false }, { rateLimitReachedType: 'reached' }]) {
        const data = limits(20, 5);
        data[1].modelUsed = codexLimits({ rateLimitsByLimitId: { [models[1]]: { primary: { usedPercent: 5 }, ...gate } } }).modelUsed;
        assert.equal(pick(data, 'large').best.agent, 'general-purpose');
        assert.equal(pick(data).best.model, models[0]);
      }
    },
    () => assert.equal(pick(limits(5, 5), 'small', 'review').best.model, models[1]),
    () => assert.equal(codexWindows({ primary: { usedPercent: 101 } })[0]?.used, 100),
    () => {
      const result = pick(limits(0, 0).map(l => ({ ...l, windows: [] })), 'large');
      assert.equal(result.delegateSize, 'medium');
      assert.match(result.why, /Claude limit unknown/);
      assert.match(result.why, /Codex limit unknown/);
      assert.equal(result.best, null);
    },
    () => assert.match(pick(limits(99, 99), 'large', 'read', { orchestrate: 100 }).why, /wait/),
    async () => {
      let now = 0, count = 0;
      const clock = Date.now;
      Date.now = () => now;
      try {
        const ask = reader({ codex: () => { if (++count === 1) throw Error(); return { windows: [{ used: 10 }], ready: true }; } });
        assert.equal((await ask())[0].why, 'unknown');
        now = 14999; assert.equal((await ask())[0].ready, false);
        now = 15000; assert.equal((await ask())[0].ready, true);
        now = 29999; assert.equal((await ask())[0].ready, true);
        assert.equal(count, 2);
      } finally { Date.now = clock; }
    },
    () => {
      // Only a model's own window was read, not the plan's: that is no known limit.
      for (const id of ['claude', 'codex']) {
        const data = limits(20, 91).map(l => l.id === id ? { ...l, ready: false } : l);
        const { best, next, why } = pick(data, 'medium', 'code', { deepseek: 100 });
        assert(![best, next].some(route => route?.agent === 'providers:deepseek'), `${id} unknown`);
        assert.match(why, /tell the user/);
      }
    },
    () => {
      const choice = pick(limits(20, 5), 'medium', 'code', { deepseek: 100 });
      assert.equal(choice.best.agent, 'providers:deepseek');
      assert.match(choice.why, /costs real money/);
      assert.notEqual(choose({ limits: limits(20, 5), size: 'medium', job: 'code', shares: { deepseek: 100 } }).best.agent, 'providers:deepseek');
      assert.equal(pick(limits(80, 90), 'medium', 'code', { deepseek: 100 }).best, null);
      assert.match(pick(limits(20, 5), 'medium', 'code', { deepseek: 50 }).why, /costs real money/);
    },
    () => {
      const data = limits(10, 10);
      data[0].windows.push({ label: 'Weekly · Claude Opus 5.6', used: 95 });
      assert.equal(pick(data, 'large').delegateSize, 'small');
      assert.equal(pick(data).next, null);
    },
    async () => {
      const modules = {
        bad: { get exports() { throw Error(); } },
        gateway: { exports: { readGatewayUsage() {}, readPlanUsage() { assert.fail('gateway reader'); } } },
        'totally-renamed.js': { exports: { readPlanUsage: () => ({ kind: 'ok', usage: { rate_limits: { seven_day_opus: { utilization: 85 } } } }) } },
      };
      assert.deepEqual((await claude(planReader(modules))).map(w => [w.label, w.used]), [['Weekly · Opus', 85]]);
    },
  ];
  // One the user added is suggested by its own share, never without one, and always as paid.
  regressions.push(async () => {
    const read = reader({ claude: () => usage('claude', 20), codex: () => usage('codex', 5), deepseek: () => ({ why: 'not connected; paid' }) });
    const codex = { id: 'codex', model: models[0], models }, groq = more => ({ id: 'groq', name: 'Groq', own: true, paid: true, share: 100, model: 'groq:llama', models: ['groq:llama'], ...more });
    const say = (size, more, source = read) => advise(size, 'code', source, {}, () => [codex, groq(more)]);
    const best = await say('medium'); assert.match(best, /Best: providers:groq \(groq:llama\)/); assert.match(best, /Groq: paid/); assert.match(best, /Groq costs real money/);
    for (const more of [{ share: 0 }, { share: undefined }, { model: null }]) assert.doesNotMatch(await say('medium', more), /providers:groq/);
    const blind = reader({ claude: () => usage('claude', 20), codex: () => { throw Error(); } });
    assert.doesNotMatch(await say('medium', {}, blind), /(?:Best:|next:) providers:groq/); assert.match(await say('medium', {}, blind), /tell the user/);
    assert.match(await say('medium', { paid: false }, blind), /Best: providers:groq/);
    // Gone from the tab, or switched off like DeepSeek here: neither is there, and nothing breaks.
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'router-home-')), { inventory } = require('../plugins/SmartRouter/engine');
    fs.mkdirSync(path.join(home, 'Providers'));
    fs.writeFileSync(path.join(home, 'Providers/providers.json'), JSON.stringify({ deepseek: { name: 'DeepSeek', model: null, models: [], env: {}, gone: 'off' }, groq: { name: 'Groq', model: null, models: [], env: {}, own: true, gone: 'removed' }, mine: { name: 'Mine', own: true, paid: true, share: 5, model: 'mine:a', models: ['mine:a'], env: {} } }));
    try {
      assert.deepEqual(inventory(home).map(p => [p.id, p.paid, p.share]), [['mine', true, 5]]);
      assert.equal((await sources(async () => null, () => inventory(home), home).deepseek()).why, 'not connected; paid');
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
  const failures = [];
  for (const [i, test] of regressions.entries()) {
    try { await test(); } catch (error) { failures.push(`${i + 1}: ${error.message}`); }
  }
  assert.deepEqual(failures, []);
  const { record, history, halfLife, read: readPrefs } = require('../plugins/SmartRouter/learning');
  const { nativeCatalog } = require('../plugins/SmartRouter/engine');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'router-learning-'));
  try {
    const file = path.join(folder, 'outcomes.json'), settings = path.join(folder, 'SmartRouter.settings.json');
    const now = Date.now(), data = limits(5, 5);
    const route = (kind, extra = {}) => choose({ size: 'large', job: 'code', limits: data, kind, ...extra });
    assert.equal(route('ui', { preferences: readPrefs(settings), history: history(file, now) }).best.agent, 'general-purpose');
    fs.writeFileSync(settings, '{broken');
    fs.writeFileSync(file, '{broken');
    assert.equal(route('ui', { preferences: readPrefs(settings), history: history(file, now) }).best.agent, 'general-purpose');
    fs.writeFileSync(settings, JSON.stringify({ ui: 'None' }));
    assert.equal(route('ui', { preferences: readPrefs(settings) }).best.agent, 'providers:codex');
    assert.equal(route('debug', { limits: limits(9, 60) }).best.agent, 'general-purpose');
    assert.match(route('debug', { limits: limits(91, 9) }).why, /9% left/);
    assert.equal(route('ui', { limits: limits(91, 9) }).best.agent, 'providers:codex');
    assert.equal(route('ui', { limits: limits(91, 9), preferences: { ui: 'Claude — always' } }).best.agent, 'general-purpose');
    assert.equal(route('ui', { limits: limits(100, 9), preferences: { ui: 'Claude — always' } }).best.agent, 'providers:codex');
    assert.equal(route('ui', { limits: limits(95, 99), preferences: { ui: 'Claude — always' } }).best.agent, 'general-purpose');
    assert.equal(route('ui', { limits: limits(95, 99) }).best, null);
    assert.equal(record(file, { ai: 'prompt text' }, now), false);
    const outcome = (ai, outcome, size = 'large') => record(file, { ai, kind: 'ui', size, outcome }, now);
    outcome('codex', 'first_time');
    assert.equal(route('ui', { history: history(file, now) }).best.agent, 'general-purpose');
    for (let i = 0; i < 6; i++) { outcome('codex', 'first_time'); outcome('claude', 'failed'); }
    const early = history(file, now);
    assert.equal(route('ui', { history: early, preferences: { ui: 'Claude — a little' } }).best.agent, 'providers:codex');
    assert.equal(route('ui', { history: early }).best.agent, 'general-purpose');
    for (let i = 0; i < 14; i++) { outcome('codex', 'first_time'); outcome('claude', 'failed'); }
    outcome('claude', 'after_correction', 'medium');
    assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).flat().every(Number.isFinite));
    const learned = history(file, now);
    assert.equal(route('ui', { history: learned }).best.agent, 'providers:codex');
    assert.match(route('ui', { history: learned }).why, /better recent record/);
    assert.equal(route('ui', { history: learned, size: 'medium' }).best.agent, 'general-purpose');
    assert.equal(route('ui', { history: history(file, now + 12 * halfLife) }).best.agent, 'general-purpose');
    assert.deepEqual(route(undefined, { history: learned, preferences: { code: 'Claude — always' } }), pick(data, 'large'));
    const unknown = [data[0], { ...data[1], model: 'future-main', models: ['future-other', 'future-main'] }];
    assert.equal(route('code', { limits: unknown }).best.model, 'future-main');
    assert.equal(route('research', { job: 'read' }).best.model, models[1]);
    const native = { model: 'claude-sonnet-9-1', models: ['claude-haiku-9-1', 'claude-opus-9-1', 'claude-sonnet-9-1'] };
    const catalog = await nativeCatalog({ webContents: { getAllWebContents: () => [{ getURL: () => 'https://claude.ai/', isDestroyed: () => false, executeJavaScript: async () => native }] } });
    const say = (size, job) => advise(size, job, async () => data, {}, () => [{ id: 'codex', model: models[0], models }], 'ui', {}, learned.map(([at]) => [at, 0, 0]), catalog);
    assert.equal(await say('medium', 'code'), 'Claude (claude-sonnet-9-1): You prefer it for UI.');
    assert.equal(await say('large', 'code'), 'Claude (claude-opus-9-1): You prefer it for UI.');
    assert.equal(await say('medium', 'review'), 'Claude (claude-opus-9-1): You prefer it for UI.');
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
  // Compare the no-kind decision and exact output against the version on origin/main.
  const { execFileSync } = require('node:child_process');
  const origin = file => execFileSync('git', ['show', `origin/main:plugins/SmartRouter/${file}`], { cwd: __dirname, encoding: 'utf8' });
  const requireRouter = require('node:module').createRequire(require.resolve('../plugins/SmartRouter'));
  const loadOrigin = (file, deps) => {
    const module = { exports: {} };
    new Function('require', 'module', origin(file))(deps, module);
    return module.exports;
  };
  const baseline = loadOrigin('choose.js', requireRouter);
  const oldAdvise = loadOrigin('index.js', id => id === './choose' ? baseline : requireRouter(id === '../_core/chats' ? '../_core/Claude/App/chats' : id)).advise;
  for (const size of baseline.sizes) for (const job of baseline.jobs) {
    for (const a of [null, 0, 50, 79, 80, 95, 100]) for (const b of [null, 0, 50, 89, 90, 100]) {
      for (const catalog of [[], [{ id: 'codex', model: models[0], models }, { id: 'local', model: 'Qwen' }], [{ id: 'codex', model: 'unknown', models: ['unknown'] }, { id: 'deepseek', model: 'deepseek-flash' }]]) {
        const options = limits(a, b, true).map(l => ({ ...l, name: l.id, windows: (l.windows ?? []).filter(w => w.used !== null) }));
        const shares = { deepseek: 65 };
        const input = { size, job, limits: options, fresh: true, shares };
        assert.deepEqual(choose(input), baseline.choose(input));
        const args = [size, job, async () => options, shares, () => catalog];
        assert.equal(await advise(...args), await oldAdvise(...args));
      }
    }
  }
  const raceFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'router-race-'));
  try {
    const file = path.join(raceFolder, 'outcomes.json');
    const { execFile } = require('node:child_process');
    const compete = () => new Promise((resolve, reject) => execFile(process.execPath, ['-e', `
      const { record } = require(process.argv[1]);
      (async () => {
        for (let i = 0; i < 25; i++) {
          for (;;) try { record(process.argv[2], { ai: 'codex', kind: 'debug', size: 'medium', outcome: 'first_time' }, 1); break; }
          catch (err) { if (err.code !== 'EEXIST') throw err; await new Promise(r => setTimeout(r, 2)); }
        }
      })().catch(err => { console.error(err); process.exitCode = 1; });`, require.resolve('../plugins/SmartRouter/learning'), file], { timeout: 5000 }, error => error ? reject(error) : resolve()));
    await Promise.all([compete(), compete()]);
    assert.equal(history(file, 1).reduce((sum, row) => sum + row[1], 0), 50);
    assert.deepEqual(fs.readdirSync(raceFolder), ['outcomes.json']);
  } finally { fs.rmSync(raceFolder, { recursive: true, force: true }); }
  let clock = Date.now();
  const tickets = receipts(() => clock);
  const work = { ai: 'claude', kind: 'ui', size: 'small' };
  const id = tickets.issue(work), accept = (input, save = () => true) => tickets.accept({ id, ...work, ...input }, save);
  const output = await advise('medium', 'code', async () => limits(91, 20), {}, () => [{ id: 'codex', model: models[0], models }], 'debug', null, null, null, null, tickets.issue);
  const returned = output.match(/\[([\w-]+)\]$/)?.[1];
  assert.ok(returned);
  assert.equal(tickets.accept({ id: returned, ai: 'codex', kind: 'debug', size: 'medium' }, () => true), true);
  assert.equal(accept({ id: 'invented' }), false);
  assert.equal(accept({ ai: 'codex' }), false);
  assert.equal(accept({ kind: 'code' }), false);
  assert.equal(accept({ size: 'large' }), false);
  assert.equal(accept({}, () => false), false);
  assert.equal(accept({}), true);
  assert.equal(accept({}), false);
  const grown = tickets.issue({ ...work, size: 'large', asked: 'toggle' }); let kept;
  assert.equal(tickets.accept({ id: grown, ...work, size: 'medium' }, () => true), false);
  assert.equal(tickets.accept({ id: grown, ...work, size: 'toggle' }, value => { kept = value; return true; }), true, 'the size that was asked still fits');
  assert.equal(kept.size, 'large', 'and what is learned is about the real one');
  const expiring = tickets.issue(work);
  clock += 86400000;
  assert.equal(accept({ id: expiring }), false);
  tickets.clear();
  assert.equal(currentChatModel({ sessions: new Map([['desktop', { model: 'claude-opus-9-1', cliSessionId: 'engine' }]]) }, 'engine'), 'claude-opus-9-1');
  // A chat on a further Claude account: its helpers use that account, so its limits count and not the first one's.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'router-further-')), later = h => new Date(Date.now() + h * 3600000).toISOString();
  try {
    const further = [{ id: 'claude-2', name: 'Claude 2', provider: 'claude' }, { id: 'claude-3', name: 'Work', provider: 'claude' }], all = () => [{ id: 'codex', model: models[0], models }, ...further];
    const save = (used, at = Date.now(), resets = later(3)) => fs.writeFileSync(path.join(home, 'Limits.json'), JSON.stringify({ 'claude-2': { at, windows: [{ label: 'five_hour', used, resets }, { label: 'seven_day', used: 1, resets: later(100) }] } }));
    const ask = async (model, kind = 'ui') => { const its = router.forChat(model, async () => limits(97, 70).slice(0, 2), all, home); return advise('medium', 'code', its.read, {}, its.providers, kind, {}, [], null, model); };
    assert.match(await ask('claude-2:claude-opus-5-6'), /limits unknown/, 'nothing known yet: not chosen'); assert.doesNotMatch(await ask('claude-2:claude-opus-5-6'), /^Claude \(/);
    save(10);
    assert.match(await ask('claude-2:claude-opus-5-6'), /^Claude \(/); assert.match(await ask('claude-opus-5-6'), /^Codex \(/); assert.match(await ask('claude-3:claude-opus-5-6'), /^Codex \(/);
    assert.doesNotMatch(await ask('claude-2:claude-opus-5-6'), /Claude 2 \(claude-2\): limits unknown/); assert.match(await ask('claude-2:claude-opus-5-6'), /Work \(claude-3\): limits unknown/);
    assert.match(await ask('claude-2:claude-opus-5-6', null), /Claude 2: 5-hour limit 10%/);
    save(100); assert.match(await ask('claude-2:claude-opus-5-6'), /^Codex \(/); save(100, Date.now(), later(-1)); assert.match(await ask('claude-2:claude-opus-5-6'), /^Claude \(/, 'full again after its reset');
    save(10, Date.now() - 1800000); assert.match(await ask('claude-2:claude-opus-5-6', null), /30 min old/);
    // Numbers that nobody keeps up any more, and broken ones: never free, never a crash, and never a reason to pay.
    for (const used of [5, 98, 100]) { save(used, Date.now() - 6 * 3600000, later(-2)); assert.match(await ask('claude-2:claude-opus-5-6'), /^Codex \(/, used + ' % from before its reset'); }
    const { further: of } = require('../plugins/SmartRouter/limits'), one = last => of({ 'claude-2': last }, further[0]), week = [{ label: 'seven_day', used: 5, resets: later(50) }];
    for (const last of [undefined, null, {}, { at: Date.now(), windows: {} }, { at: Date.now(), windows: [null] }, { at: Date.now(), windows: [{ label: 'five_hour', used: 'x' }] }]) assert.equal(one(last).ready, false);
    for (const at of [undefined, 'x', Date.now() + 86400000]) assert.equal(one({ at, windows: week }).staleAt, 0, 'an age that nobody knows is old');
    assert.equal('staleAt' in one({ at: Date.now(), windows: week }), false);
    fs.writeFileSync(path.join(home, 'Limits.json'), '{'); assert.doesNotMatch(await ask('claude-2:claude-opus-5-6'), /^Claude \(/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
  const now = Date.now();
  const typed = { size: 'small', job: 'code', kind: 'code', chatModel: 'claude-opus-9-1', now, limits: limits(10, 20) };
  typed.limits[0].model = 'claude-sonnet-9-1';
  typed.limits[0].windows.push({ label: 'Weekly · Opus', used: 100 });
  assert.notEqual(choose(typed).best.agent, 'this chat');
  assert.notEqual(choose({ ...typed, chatModel: undefined }).best.agent, 'this chat');
  assert.equal(choose({ ...typed, chatModel: 'claude-sonnet-9-1' }).best.agent, 'this chat');
  assert.equal(choose({ ...typed, size: 'medium', job: 'plan', kind: 'plan', limits: limits(50, 50) }).best.agent, 'general-purpose');
  const reset = limits(91, 20);
  reset[0].windows[0].resets = new Date(now + 60000).toISOString();
  assert.equal(choose({ ...typed, size: 'medium', kind: 'ui', limits: reset }).best.agent, 'general-purpose');
  // What is left is lost at a reset, so a limit that ends soon goes first. Not when the week is being used too fast, or when the person clearly wants the other.
  const at = h => new Date(now + h * 3600000).toISOString(), soon = (five, week, left = 76, codex = 167) => { const l = limits(0, 0); l[0].windows = [{ label: '5-hour limit', used: five, resets: at(3.5) }, { label: 'Weekly · all models', used: week, resets: at(left) }]; l[1].windows = [{ label: 'weekly', used: 0, resets: at(codex) }]; return l; };
  for (const kind of ['code', undefined]) {
    const go = (l, more) => choose({ size: 'medium', job: 'code', kind, now, limits: l, ...more });
    const today = go(soon(4, 46)); assert.equal(today.best.agent, 'general-purpose'); assert.match(today.why, /54% of its weekly limit is unused and would be lost at the reset in 3 days/);
    assert.equal(go(soon(4, 70)).best.agent, 'providers:codex');
    assert.equal(go(soon(97, 46)).best.agent, 'providers:codex');
    assert.match(go(soon(4, 46, 76, 2)).best.agent, /codex/);
  }
  assert.equal(choose({ size: 'medium', job: 'code', kind: 'code', now, limits: soon(4, 46), preferences: { code: 'Codex — clearly' } }).best.agent, 'providers:codex');
  const wish = soon(80, 50, 80, 4); wish[1].windows[0].used = 5; assert.equal(choose({ size: 'medium', job: 'code', kind: 'ui', now, limits: wish, preferences: { ui: 'Claude — clearly' } }).best.agent, 'general-purpose');
  for (const kind of ['code', undefined]) { const open = soon(4, 90); open[0].windows[1].resets = null; open[1].windows[0].used = 20; assert.equal(choose({ size: 'medium', job: 'code', kind, now, limits: open }).best.agent, 'providers:codex'); }
  // A week that ends within the hour goes before a full one that ends next week, whatever the 5-hour limits do. Those start anew all the time and decide nothing.
  for (const kind of ['code', undefined]) {
    const pair = (five, back, week, left) => { const l = soon(five, week, left, 150); l[0].windows[0].resets = at(back); l[1].windows.unshift({ label: '300 min', used: 0, resets: at(4.5) }); return choose({ size: 'medium', job: 'code', kind, now, limits: l }); };
    for (const x of [[20, 2, 60, 1], [5, 1, 10, 1], [20, 2, 78, 1], [70, 4.5, 10, 1]]) { assert.equal(pair(...x).best.agent, 'general-purpose', x.join()); assert.match(pair(...x).why, /weekly limit is unused and would be lost at the reset in 1 h/); }
    for (const x of [[10, 1, 10, 140], [20, 2, 50, 100]]) assert.equal(pair(...x).best.agent, 'providers:codex', x.join());
  }
  // Each factor adds its part, and the person sets how much. What would be lost counts less when the week leaves little of it.
  const { weights, limitsOf } = require('../plugins/SmartRouter/weights'), set = (shares, l = soon(4, 46)) => choose({ size: 'medium', job: 'code', kind: 'code', now, limits: l, shares }).best.agent;
  assert.equal(set({ reset: 0 }), 'providers:codex'); assert.equal(set({ split: 0, reset: 0, room: 0 }), 'providers:codex'); assert.equal(set({ split: 200 }), 'providers:codex');
  assert.ok(limitsOf(soon(4, 46)[0].windows, now).reset > 1.9 * limitsOf(soon(4, 90)[0].windows, now).reset); assert.ok(limitsOf(soon(4, 70)[0].windows, now).pace < 0);
  assert.deepEqual(limitsOf([{ label: 'odd', used: 5, resets: 'never' }], now), { reset: 0, pace: 0, soonest: undefined });
  for (const key of Object.keys(weights)) assert.equal(require('../plugins/SmartRouter/plugin.json').settings[key].default, weights[key], key);
  // Time never makes a paid helper come first.
  for (const week of [46, 70, 95]) for (const used of [0, 50, 85]) { const bare = soon(4, week), l = soon(4, week); for (const x of [bare, l]) { x[1].windows[0].used = used; x.push({ id: 'paid', own: true, paid: true, ready: true, model: 'p', share: 60, windows: [] }); } bare.forEach(x => x.windows?.forEach(w => { w.resets = null; }));
    const go = y => choose({ size: 'medium', job: 'code', kind: 'code', now, limits: y, fresh: true }).best.agent === 'providers:paid'; assert.equal(go(l), go(bare), `${week} ${used}`); }
  const capped = limits(30, 0);
  Object.assign(capped[1], codexLimits({ rateLimits: { primary: { usedPercent: 20 } }, rateLimitsByLimitId: { [models[1]]: { primary: { usedPercent: 99, resetsAt: (now + 60000) / 1000 } } } }));
  assert.equal(choose({ ...typed, size: 'large', limits: capped }).best.agent, 'providers:codex');
  const table = [0, 50, 65, 80, 88, 92, 95, 99].map(used => ['None', 'Claude — a little', 'Claude — clearly'].map(pref => {
    const { best } = choose({ ...typed, size: 'medium', limits: limits(used, 20), preferences: { code: pref } });
    return best.agent === 'general-purpose' ? 'Claude' : 'Codex';
  }));
  assert.deepEqual(table, [
    ['Claude', 'Claude', 'Claude'],
    ...Array.from({ length: 2 }, () => ['Codex', 'Claude', 'Claude']),
    ...Array.from({ length: 2 }, () => ['Codex', 'Codex', 'Claude']),
    ...Array.from({ length: 3 }, () => ['Codex', 'Codex', 'Codex']),
  ]);
  for (const size of ['toggle', 'small', 'medium', 'large']) {
    const own = size === 'toggle' || size === 'small', work = pick(limits(5, 5), size);
    assert.equal(work.best.agent, own ? 'this chat' : 'providers:codex', 'a few steps cost less than a handoff');
    assert.equal((own ? work.next : work.best).model, size === 'large' ? models[1] : models[0]);
    assert.notEqual(pick(limits(5, 5), size, 'review').best.agent, 'this chat', 'nobody reviews their own work');
    assert.equal(pick(limits(5, 5), size, 'plan').best.agent, 'this chat');
  }
  assert.equal(pick(limits(5, 5), 'medium', 'review').best.model, models[1]);
  assert.equal(pick(limits(5, 5, true), 'large', 'read').best.model, models[2]);
  assert.equal(pick(limits(5, 60, true), 'large', 'read').best.agent, 'providers:local');
  assert.notEqual(pick(limits(5, 60, true), 'medium', 'read').best.agent, 'providers:local');
  assert.notEqual(pick(limits(5, 60, true), 'large', 'code').best.agent, 'providers:local');
  assert.equal(pick(limits(79, 5)).next.agent, 'general-purpose');
  assert.equal(pick(limits(80, 5)).next, null);
  assert.equal(pick(limits(80, 5), 'small').best.agent, 'providers:codex', 'Claude is nearly used up');
  assert.equal(pick(limits(80, 5), 'toggle').best.agent, 'this chat');
  assert.equal(pick(limits(80, 90), 'toggle').best, null, 'both are nearly used up');
  assert.equal(pick(limits(80, 5), 'large').delegateSize, 'medium');
  assert.equal(pick(limits(96, 5), 'large').delegateSize, 'small');
  assert.match(pick(limits(80, 90, true), 'large', 'read').why, /wait/);
  assert.equal(pick(limits(60, 20), 'medium', 'code', { claude: 100, codex: 0 }).best.agent, 'general-purpose');
  assert.equal(pick(limits(60, 20), 'medium', 'code', { orchestrate: 50 }).next, null);
  for (const c of [0, 80, 99]) for (const x of [0, 90, 100]) {
    const actual = pick(limits(c, x, true), 'large', 'read', { deepseek: 0 });
    assert.doesNotMatch(JSON.stringify(actual), /deepseek/i);
    assert.deepEqual(actual, pick(limits(c, x, true), 'large', 'read', { deepseek: 0 }));
  }
  assert.equal(pick([{ ...usage('claude', 10), windows: [...usage('claude', 10).windows, ...usage('claude', 100, 'Weekly · Fable').windows] }, limits(0, 0)[1]]).next.agent, 'general-purpose');
  assert.equal(gpuReady('30, 8500, 16000').ready, true);
  for (const data of ['70, 8500, 16000', '30, 15000, 16000', 'N/A, 10, 5000', '30, 2500, 8000\n1, 500, 4000']) assert.equal(gpuReady(data).ready, false);
  assert.deepEqual(codexWindows({ primary: { usedPercent: '99' }, secondary: { usedPercent: -1 } }), []);
  assert.deepEqual(codexWindows({ primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 1800000000 }, secondary: null }), [{ label: '300 min', used: 25, resets: '2027-01-15T08:00:00.000Z' }]);
  assert.equal(codexLimits({ rateLimits: { primary: { usedPercent: 5 }, ordinaryUsageAllowed: false } }).windows.at(-1).used, 100);
  const scoped = limits(5, 5);
  scoped[1].modelUsed = codexLimits({ rateLimitsByLimitId: { 'gpt-6.3-astra': { primary: { usedPercent: 99 } } } }).modelUsed;
  assert.equal(pick(scoped, 'large').best.agent, 'general-purpose');
  assert.equal(pick(scoped).best.model, models[0]);
  const qwen = { list: 'http://127.0.0.1:11434/v1/models', real: 'qwen:latest' };
  const ps = models => async url => { assert.equal(url, 'http://127.0.0.1:11434/api/ps'); return { ok: true, json: async () => ({ models }) }; };
  assert.equal(await loaded(qwen, undefined, ps([])), false);
  assert.equal(await loaded(qwen, undefined, ps([{ name: qwen.real, size_vram: 0 }])), false);
  assert.equal(await loaded(qwen, undefined, ps([{ name: qwen.real, size_vram: 500 }])), true);
  const app = { 'C:/app/index.chunk-hyoleqwf.js': { exports: { readPlanUsage: async () => ({ kind: 'ok', usage: { rate_limits: { five_hour: { utilization: 10 }, seven_day: { utilization: 20 }, model_scoped: [{ display_name: 'Fable', utilization: 99 }, null] } } }) } } };
  assert.deepEqual((await claude(planReader(app))).map(w => w.used), [10, 20, 99]);
  assert.deepEqual(await claude(planReader({})), []);
  // Claude loads its usage reader when first asked for usage. Until then it is only a file, next to one for gateways.
  const chunks = fs.mkdtempSync(path.join(os.tmpdir(), 'router-'));
  try {
    const usageFile = (name, used, more = '') => fs.writeFileSync(path.join(chunks, name), `${more}exports.readPlanUsage=async()=>({kind:"ok",usage:{rate_limits:{five_hour:{utilization:${used}}}}});`);
    fs.writeFileSync(path.join(chunks, 'index.chunk-main.js'), 'require("./index.chunk-plan.js").readPlanUsage');
    usageFile('index.chunk-gateway.js', 99, 'exports.readGatewayUsage=1;');
    usageFile('index.chunk-plan.js', 12);
    const asked = [], load = file => { asked.push(path.basename(file)); return require(file); };
    const source = sources(planReader({ [path.join(chunks, 'index.chunk-main.js')]: { exports: {} } }, load), () => [], chunks);
    const [now, again] = await Promise.all([source.claude(), source.claude()]);
    assert.deepEqual([now.ready, now.windows.map(w => w.used)], [true, [12]]);
    assert.deepEqual(again, now);
    assert.deepEqual(asked, ['index.chunk-plan.js'], 'one search, and not the gateway reader');
    let broken = true;
    const retried = sources(planReader({ [path.join(chunks, 'index.chunk-main.js')]: { exports: {} } }, file => { if (broken) throw Error(); return require(file); }), () => [], chunks);
    assert.equal((await retried.claude()).ready, false);
    broken = false;
    assert.equal((await retried.claude()).ready, true, 'a failed search is tried again');
    // Files that Windows reads for the first time, 408 of them before the right one as in Claude 20.3155.
    const realRead = fs.promises.readFile;
    for (let i = 0; i < 407; i++) fs.writeFileSync(path.join(chunks, `index.chunk-a${i}.js`), '');
    let reading = 0, most = 0;
    fs.promises.readFile = async (...args) => { most = Math.max(most, ++reading); await new Promise(r => setTimeout(r, 16)); reading--; return realRead(...args); };
    try {
      const first = await reader({ claude: sources(planReader({ [path.join(chunks, 'index.chunk-main.js')]: { exports: {} } }, load), () => [], chunks).claude })();
      assert.deepEqual([first[0].ready, most], [true, 32], 'the first answer is in time');
    } finally { fs.promises.readFile = realRead; }
    // One that can't be loaded doesn't hide the next, and a chat that opens starts the search.
    fs.writeFileSync(path.join(chunks, 'index.chunk-b.js'), 'throw Error("broken"); exports.readPlanUsage=1;');
    fs.appendFileSync(path.join(chunks, 'index.chunk-plan.js'), 'globalThis.planLoads=(globalThis.planLoads||0)+1;');
    delete require.cache[path.join(chunks, 'index.chunk-plan.js')];
    const user = path.join(chunks, 'user'), Port = class { postMessage() {} close() {} };
    await router.start({ venclave: { setting: async () => undefined }, userDir: user, pluginDir: path.join(__dirname, '../plugins/SmartRouter'), modules: { [path.join(chunks, 'index.chunk-main.js')]: { exports: {} } }, electron: { MessageChannelMain: class { port1 = new Port(); port2 = new Port(); } } });
    try {
      const { port, token } = JSON.parse(fs.readFileSync(path.join(user, 'data/SmartRouter/bridge.json'), 'utf8'));
      const feedback = await fetch(`http://127.0.0.1:${port}/how_it_went?ai=codex&kind=debug&size=large&outcome=first_time`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
      assert.match(await feedback.text(), /unused routing ID/);
      assert.equal(fs.existsSync(path.join(user, 'data/SmartRouter/outcomes.json')), false);
      assert.equal((await fetch(`http://127.0.0.1:${port}/ready`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })).status, 204);
      for (let i = 0; i < 100 && !globalThis.planLoads; i++) await new Promise(r => setTimeout(r, 20));
      assert.equal(globalThis.planLoads, 1, 'found when a chat opens');
    } finally { router.stop(); }
    fs.rmSync(path.join(chunks, 'index.chunk-b.js'));
    fs.rmSync(path.join(chunks, 'index.chunk-plan.js'));
    const none = sources(planReader({ [path.join(chunks, 'index.chunk-main.js')]: { exports: {} } }, load), () => [], chunks);
    assert.deepEqual(await none.claude(), { windows: [], ready: false, why: 'unknown' });
  } finally { fs.rmSync(chunks, { recursive: true, force: true }); }
  let called = 0, aborted = false;
  const read = reader({ claude: () => { throw Error('secret'); }, codex: signal => new Promise(() => signal.addEventListener('abort', () => { aborted = true; })), local: () => Promise.reject(Object.assign(Error(), { code: 'ENOENT' })), deepseek: () => { called++; return { why: 'paid' }; } }, 15);
  const [one, two] = await Promise.all([read(), read()]);
  assert.deepEqual(one, two); assert.equal(called, 1); assert(aborted);
  assert.deepEqual(one.map(l => l.why), ['unknown', 'unknown', 'unknown', 'paid']);
  assert.match(await advise('medium', 'code', read, {}, () => []), /Best: none/);

  const { measure, mentions, sizeOf } = require('../plugins/SmartRouter/size');
  assert.deepEqual([0, 1, 2, 3, 4, 15, 16, 900].map(sizeOf), ['toggle', 'toggle', 'small', 'small', 'medium', 'medium', 'large', 'large']);
  const code = fs.mkdtempSync(path.join(os.tmpdir(), 'venclave-size-'));
  try {
    const git = (...args) => require('node:child_process').execFileSync('git', ['-C', code, ...args], { windowsHide: true });
    git('init', '-q'); fs.writeFileSync(path.join(code, '.gitignore'), 'built/\n'); fs.mkdirSync(path.join(code, 'built'));
    for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(code, `file ${i}.js`), i < 16 ? 'logIn(user);\n' : i < 18 ? 'logInAgain(); --all\n' : '');
    fs.writeFileSync(path.join(code, 'built/out.js'), 'logIn();');
    assert.equal(await mentions(code, ['logIn'], 5000), 16, 'whole names, files not added yet too, nothing ignored');
    assert.equal(await mentions(code, ['logIn', 'logInAgain'], 5000), 18, 'a file counts once');
    assert.equal(await mentions(code, ['--all'], 5000), 2, 'a name is never an option');
    assert.equal(await mentions(code, ['nowhereAtAll'], 5000), 0);
    const trap = path.join(code, 'ran'); git('config', 'core.fsmonitor', `touch "${trap.replaceAll('\\', '/')}"; false`);
    git('config', 'submodule.recurse', 'true'); assert.equal(await mentions(code, ['logIn'], 5000), 16);
    await mentions(code, ['logIn'], 5000); assert.equal(fs.existsSync(trap), false, 'the folder starts no program of its own');
    for (const [folder, names] of [[code, []], [code, ['a']], ['here', ['logIn']], ['\\\\server\\share', ['logIn']], [path.join(code, 'gone'), ['logIn']], [code + '\0', ['logIn']]]) assert.equal(await mentions(folder, names, 5000), null);
    const ask = (more, files = 16) => measure({ size: 'small', job: 'code', folder: code, names: ['logIn'], ...more }, async () => files);
    assert.deepEqual(await ask({}), { size: 'large', failed: undefined, note: 'Treat as large, not small: 16 files mention it. ' });
    assert.deepEqual(await ask({ size: 'large' }, 1), { size: 'large', failed: undefined, note: '' }, 'never smaller than asked');
    assert.deepEqual(await ask({}, null), { size: 'small', failed: undefined, note: '' });
    assert.deepEqual(await ask({ job: 'read' }), { size: 'small', failed: undefined, note: '' });
    assert.deepEqual(await ask({ failed: true }, null), { size: 'small', failed: true, note: 'The last try failed: take a stronger one. ' });
    for (const [job, kind] of [['code'], ['read'], ['code', 'ui'], ['code', 'debug'], ['read', 'research']]) for (const size of ['toggle', 'small', 'medium', 'large']) {
      const said = await advise(size, job, async () => limits(10, 20, true).map(l => ({ windows: [], ...l })), {}, () => [{ id: 'codex', model: models[0], models }], kind, null, null, null, 'claude-opus-5', undefined, measure({ size, job, failed: true }));
      assert.doesNotMatch(said.split('\n').at(-1), /this chat|This chat|sonnet|-sol|-luna|qwen/i, `${job} ${kind} ${size}: ${said}`);
    }
    assert.equal((await ask({ size: 'huge' })).size, 'huge', 'a wrong size is still refused');
    const told = [], grew = await advise('small', 'code', async () => limits(10, 20), {}, () => [{ id: 'codex', model: models[0], models }], 'code', null, null, null, null, route => { told.push(route); return 'x'; }, ask({}));
    assert.match(grew, /^Treat as large, not small: 16 files mention it\. /);
    assert.deepEqual([told[0].size, told[0].asked], ['large', 'small']);
  } finally { fs.rmSync(code, { recursive: true, force: true }); }

  const capture = async (enabled, live = enabled, afterStart = live, stillOn = enabled) => {
    const handlers = {}, put = [], name = 'mcp__plugin_smart-router__who_should_do_it';
    register((event, a, b) => { handlers[event] = b ? (...args) => { assert(a.tool.includes(args[1].tool)); return b(...args); } : a; return { catch() {} }; });
    const $ = { fs: { read: async () => { if (!enabled) throw Error(); return JSON.stringify({ port: 1234, token: 'a'.repeat(64) }); } }, plugin: { root: '/test' }, tool: { register: spec => { put.push(spec); return { tool: name }; } }, session: { id: async () => 'test-session' }, http: { fetch: async url => ({ ok: live, text: url }) } };
    await handlers['session.start']($, {}, () => 'started');
    live = afterStart; enabled = stillOn;
    const apply = blocks => handlers['prompt.context']($, { blocks }, e => e);
    const context = await apply([]);
    return { put, context, repeated: await apply(context.blocks), answer: args => handlers['tool.run']($, { tool: name, size: 'small', job: 'code', ...args }) };
  };
  const first = await capture(true);
  assert.deepEqual(first.put, (await capture(true)).put);
  assert.equal(first.put[0].isDeferred, false);
  assert.deepEqual(first.context, (await capture(true)).context);
  assert.deepEqual(first.repeated, first.context);
  assert.deepEqual((await capture(true, true, false)).context, first.context, 'one late answer changes nothing in the chat');
  assert.deepEqual((await capture(true, true, true, false)).context.blocks, [], 'switched off');
  assert.match(first.context.blocks[0]?.text ?? '', /^Make one known change yourself without asking.*anything bigger ask first/, 'a small fix still asks, since the limits decide');
  assert.match(first.context.blocks[0]?.text ?? '', /mcp__plugin_smart-router__who_should_do_it.*ToolSearch/);
  assert.deepEqual((await capture(false)).context.blocks, []);
  assert.match(first.context.blocks[0].text, /explicit AI choice takes precedence/);
  assert.match((await first.answer()).result, /size=small&job=code&session=test-session/, 'the chat is always told');
  assert.match((await first.answer({ kind: 'debug' })).result, /kind=debug&session=test-session/);
  assert.match((await first.answer({ folder: 'E:\\\\a b', names: ['logIn', 'a&b'], failed: true })).result, /folder=E%3A%5C%5Ca\+b&failed=true&names=logIn&names=a%26b/);
  assert.match((await first.answer({ action: 'how_it_went', id: 'receipt', ai: 'codex', kind: 'debug', outcome: 'after_correction' })).result, /how_it_went\?id=receipt&ai=codex&kind=debug&size=small&outcome=after_correction/);
  assert.deepEqual((await capture(false)).put, []);
  assert.deepEqual((await capture(true, false)).put, []);
  console.log('SmartRouter tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
