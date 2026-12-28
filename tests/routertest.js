const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { choose } = require('../plugins/SmartRouter/choose');
const { wallet, reader, claude, planReader, codexWindows, codexLimits, loaded, gpuReady } = require('../plugins/SmartRouter/limits');
const router = require('../plugins/SmartRouter'), { advise, sources } = router;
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

  const capture = async (enabled, live = enabled, afterStart = live, stillOn = enabled) => {
    const handlers = {}, put = [], name = 'mcp__plugin_smart-router__who_should_do_it';
    register((event, a, b) => { handlers[event] = b ? (...args) => { assert(a.tool.includes(args[1].tool)); return b(...args); } : a; return { catch() {} }; });
    const $ = { fs: { read: async () => { if (!enabled) throw Error(); return JSON.stringify({ port: 1234, token: 'a'.repeat(64) }); } }, plugin: { root: '/test' }, tool: { register: spec => { put.push(spec); return { tool: name }; } }, http: { fetch: async url => ({ ok: live, text: url }) } };
    await handlers['session.start']($, {}, () => 'started');
    live = afterStart; enabled = stillOn;
    const apply = blocks => handlers['prompt.context']($, { blocks }, e => e);
    const context = await apply([]);
    return { put, context, repeated: await apply(context.blocks), answer: () => handlers['tool.run']($, { tool: name, size: 'small', job: 'code' }) };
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
  assert.match(first.put[0].description, /explicit AI choice first/);
  assert.match((await first.answer()).result, /size=small&job=code/);
  assert.deepEqual((await capture(false)).put, []);
  assert.deepEqual((await capture(true, false)).put, []);
  console.log('SmartRouter tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
