// A chat whose provider is gone, off or not there yet never gets Claude's address or login, and nothing of it leaves this PC.
// The real plugin with a stand-in for Claude's app and for a service.   node goneprovidertest.js
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), { execFileSync } = require('child_process');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'goneprovider-')), data = path.join(work, 'data');
delete process.env.DEEPSEEK_API_KEY;   // nothing here may reach a real service
process.env.CODEX_HOME = path.join(work, 'codex');
const started = [], child = require('child_process');
child.spawn = (file, args, options) => { started.push({ args, env: options.env }); };
const plugin = require('../plugins/Providers'), guard = require('../plugins/_core/ProviderGuard');
const { address, isNear } = require('../plugins/Providers/address');
const KEY = 'fake-key-0123456789', LOGIN = { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', ANTHROPIC_API_KEY: 'claude-login', ANTHROPIC_BASE_URL: 'https://claude.example' };
const nap = ms => new Promise(r => setTimeout(r, ms));

const seen = [];
let slow = null, models = ['llama-9', 'qwen-9'], listState = 200;
const service = http.createServer(async (req, res) => {
  let text = ''; for await (const p of req) text += p;
  seen.push({ url: req.url, text, auth: req.headers.authorization });
  if (req.url.endsWith('/models')) { res.writeHead(listState, { 'content-type': 'application/json' }); return res.end(JSON.stringify(listState === 200 ? { object: 'list', data: models.map(id => ({ id, object: 'model', context_window: 100000 })) } : { error: { message: 'bad key ' + KEY } })); }
  if (text.includes('REPEAT_THE_KEY')) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { message: 'Incorrect key: ' + KEY } })); }
  const say = (content, more = {}) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content }, ...more }] })}\n\n`);
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  say('one ');
  if (text.includes('GO_SLOW')) await new Promise(r => { slow = r; });
  say('two', { finish_reason: 'stop' });
  res.end('data: [DONE]\n\n');
});

// What starts an engine: gives back its environment, or fails when it is Claude's.
const start = model => { child.spawn('C:\\claude-code\\1\\claude.exe', ['--output-format', 'stream-json', '--model', model], { env: { ...LOGIN, PATH: 'p' } }); return started.at(-1).env; };
const notClaude = (model, why) => { const env = start(model); assert.match(env.ANTHROPIC_BASE_URL, /^http:\/\/127\.0\.0\.1:\d+\//, why); assert(!JSON.stringify(env).includes('claude-login'), why); return env; };
const isClaude = model => assert.deepEqual([start(model).ANTHROPIC_BASE_URL, started.at(-1).env.ANTHROPIC_API_KEY], [LOGIN.ANTHROPIC_BASE_URL, 'claude-login'], model);
const post = (env, body, count = '') => fetch(env.ANTHROPIC_BASE_URL + '/v1/messages' + count, { method: 'POST', headers: { authorization: 'Bearer ' + env.ANTHROPIC_AUTH_TOKEN }, body: JSON.stringify({ messages: [{ role: 'user', content: 'MY_HISTORY' }], ...body }) });

class Port { postMessage() {} close() {} }
const chat = (model, more) => ({ sessionId: 's' + model, model, backend: { kind: 'local' }, lastActivityAt: Date.now(), ...more });
const sessions = new Map([chat('claude-opus-5-6'), chat('Old-Local-7B'), chat('forgotten-model'), chat('us.anthropic.claude-nova-9')].map(c => [c.sessionId, c]));
class Settings { constructor(app) { this.deps = { getSession: id => app.sessions.get(id) }; } async setModel() {} childModel(c) { return c.model; } }
const app = { sessions, sessionQuerySpawner: { spawnSessionQuery() {} }, canRestartForModelNow: () => true, restartLosesWorkKind() {}, availableCodeModelIds: ['claude-opus-5-6', 'nova-7'], setAvailableCodeModels(ids) { this.availableCodeModelIds = ids; }, async applyModelByRestart(id, m) { restarted.push([id, m]); sessions.get(id).model = m; return 'restarted'; }, sessionTitleSync: { async maybeTitleViaCli() { titled++; } } };
app.sessionModelSettings = new Settings(app);
let titled = 0;
const restarted = [];
const namer = { generateTitle: async () => 'T', generateTitleAndBranch: async () => ({ title: 'T' }) };
const logs = [], opened = [];
const ctx = {
  venclave: { setting: async () => '' }, userDir: work, pluginDir: path.join(__dirname, '../plugins/Providers'), log: t => logs.push(t),
  modules: { a: { exports: { claudeCodeSessionManager: app } }, b: { exports: namer } },
  electron: { MessageChannelMain: class { port1 = new Port(); port2 = new Port(); }, app: { on() {}, removeListener() {} }, webContents: { getAllWebContents: () => [] }, shell: { openExternal: u => opened.push(u) } },
};
const files = (at = data) => fs.readdirSync(at, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(at, e.name)) : [path.join(at, e.name)]);

(async () => {
  await new Promise(r => service.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + service.address().port;
  // What an older version left: its agents, with a model whose server isn't running now.
  fs.mkdirSync(path.join(data, 'Providers'), { recursive: true });
  fs.writeFileSync(path.join(data, 'Providers/providers.json'), JSON.stringify({ local: { name: 'Local', calls: ['local', 'old'], models: ['Old-Local-7B'], env: {} } }));
  fs.mkdirSync(path.join(data, 'ProviderList'));
  for (const id of ['local', 'ollama']) fs.writeFileSync(path.join(data, 'ProviderList', id + '.json'), '{"enabled":false,"later":"kept"}');   // so no real server on this PC is asked
  try {
    // 1. Before anything is loaded, and after.
    const entry = { started: false }, choose = on => fs.writeFileSync(path.join(work, 'plugins.json'), JSON.stringify({ Providers: on })), always = { ...ctx, pluginDir: path.join(__dirname, '../plugins/_core/ProviderGuard') };
    globalThis.__claudePlugins = { entries: new Map([['Providers', entry]]) };
    choose(true); await guard.start(always);
    const early = notClaude('Old-Local-7B', 'before the plugin starts');
    assert.equal((await post(early, { model: 'Old-Local-7B' })).status, 503, 'Claude Code tries again by itself');
    const starting = plugin.start(ctx); notClaude('Old-Local-7B', 'while the plugin starts');
    isClaude('claude-opus-5-6');
    await starting; entry.started = true;
    let reply = await post(early, { model: 'Old-Local-7B' }); assert.equal(reply.status, 400); assert.match((await reply.json()).error.message, /on this PC is switched off/, 'what began before is passed on');
    notClaude('Old-Local-7B', 'its server is not running');
    notClaude('forgotten-model', 'a chat from before there was a list of models');
    // Claude's own, also those nobody has heard of, by any name.
    for (const m of ['claude-opus-5-6', 'claude-nova-9-20290101', 'nova-7', 'us.anthropic.claude-nova-9', 'opus', 'sonnet[1m]', 'default']) isClaude(m);
    for (const m of ['Old-Local-7B', 'forgotten-model']) assert(app.availableCodeModelIds.includes(m), 'the app must go on knowing it');
    if (!plugin.tab) throw new Error('no tab');

    // 2. A service is added, used, switched off and removed.
    const tab = plugin.tab();
    const add = await tab.run({ what: 'add', name: 'Fake One', url: url + '/v1/chat/completions', key: KEY });
    assert.deepEqual([add.ok, add.id], [true, 'fake-one'], JSON.stringify(add));
    const one = () => tab.status().list.find(p => p.id === 'fake-one');
    assert.deepEqual([one().word, one().url, one().models.map(m => m.id), one().key], ['Ready', url + '/v1', ['llama-9', 'qwen-9'], true]);
    const model = 'fake-one:llama-9', env = notClaude(model);
    sessions.set('mine', chat(model, { sessionId: 'mine', initialMessage: 'secret start' }));
    let answer = await post(env, { model, stream: true });
    assert.equal(answer.status, 200); assert.match(await answer.text(), /msg_ven_fake-one_[\s\S]*one [\s\S]*two/);
    assert.equal(seen.at(-1).auth, 'Bearer ' + KEY); assert.equal(JSON.parse(seen.at(-1).text).model, 'llama-9');
    assert.equal(one().chats, 1);
    // The key is nowhere but in its file, which only this user can open.
    answer = await (await post(env, { model, messages: [{ role: 'user', content: 'REPEAT_THE_KEY' }] })).text();
    assert.match(answer, /your key/);
    const all = JSON.stringify([add, tab.status(), logs, answer]) + files().filter(f => !f.endsWith('.key')).map(f => fs.readFileSync(f, 'utf8')).join('');
    assert(!all.includes(KEY), 'the key got out');
    if (process.platform === 'win32') assert.equal(execFileSync('icacls', [path.join(data, 'ProviderKeys/fake-one.key')]).toString().split('\n').filter(l => /:\(/.test(l)).length, 1, 'one user');

    // An answer that runs is not cut off by a change.
    const running = await post(env, { model, stream: true, messages: [{ role: 'user', content: 'GO_SLOW' }] });
    await nap(100);
    assert((await tab.run({ what: 'set', id: 'fake-one', field: 'name', value: 'Fake 1' })).ok);
    assert((await tab.run({ what: 'set', id: 'fake-one', field: 'enabled', value: false })).ok);
    slow(); assert.match(await running.text(), /two[\s\S]*message_stop/, 'the running answer came to its end');

    const nothing = async (say, why) => {
      const env = notClaude(model, why), count = seen.length;
      for (const [body, more] of [[{ model }], [{ model: 'claude-haiku-5-5' }], [{ model, stream: true, messages: [{ role: 'user', content: 'sum it up ' + 'x'.repeat(90000) }] }], [{ model }, '/count_tokens']]) {
        const reply = await post(env, body, more), said = (await reply.json()).error.message;
        assert.equal(reply.status, 400); assert.match(said, say, why); assert.match(said, /Nothing was sent/);
      }
      assert.equal(seen.length, count, 'the service got nothing');
    };
    await nothing(/Fake 1 is switched off\. Turn it on in Venclave under Providers/, 'off');
    assert.equal(one().word, 'Off');
    assert((await tab.run({ what: 'set', id: 'fake-one', field: 'enabled', value: true })).ok); await nap(200);
    assert.equal((await post(notClaude(model), { model })).status, 200, 'on again');
    // Its model disappears: the chat stays with the provider, and the service says it.
    models = ['qwen-9']; await tab.run({ what: 'check', id: 'fake-one' });
    assert.deepEqual(one().models.map(m => m.id), ['qwen-9']);
    answer = await post(notClaude(model), { model }); assert.equal(answer.status, 400); assert.match((await answer.json()).error.message, /not a model of Fake 1 now.*model menu/);

    assert((await tab.run({ what: 'remove', id: 'fake-one' })).ok);
    await nothing(/Fake 1 is not in Venclave any more\. Pick another model/, 'removed');
    assert(app.availableCodeModelIds.includes(model) && !app.availableCodeModelIds.includes('fake-one:qwen-9'));
    assert(!fs.existsSync(path.join(data, 'ProviderKeys/fake-one.key')) && !fs.existsSync(path.join(data, 'ProviderList/fake-one.json')));

    // A message to it, and the name of its chat.
    const who = JSON.parse(fs.readFileSync(path.join(data, 'Providers/providers.json'), 'utf8'));
    assert(plugin.calledBy(Object.values(who))('@fake-one hi')); assert.match(who['fake-one'].gone, /not in Venclave any more/); assert.match(who.local.gone, /switched off/);
    assert(!fs.existsSync(path.join(data, 'Providers/agents/fake-one.md')));
    assert.equal(await namer.generateTitle('@fake-one hi'), 'Private message'); assert.equal(await namer.generateTitle('secret start'), 'Private message'); assert.equal(await namer.generateTitle('fix it'), 'T');
    await app.sessionTitleSync.maybeTitleViaCli(sessions.get('mine')); assert.equal(titled, 0);
    const on = {}, { register } = require('../plugins/Providers/agents-plugin/hooks/agents.ts');
    register((name, f) => { on[name] = f; return { catch() {} }; });
    const $ = { plugin: { root: path.join(data, 'Providers') }, fs: { read: async f => fs.readFileSync(f, 'utf8') }, state: { get: async () => ({}) }, clock: { after() {} } };
    const say = async text => (await on['prompt.submit']($, { text, origin: { kind: 'composer' } }, () => ({ claude: true })));
    assert.match((await say('@fake-one hi')).drop, /not in Venclave any more.*not to Claude/); assert.deepEqual(await say('hi'), { claude: true });
    // A name that begins like another one is not the other one.
    who['fake'] = { name: 'Fake', calls: ['fake'], model: 'm', models: ['m'], env: {}, args: [] };
    $.fs.read = async f => f.endsWith('providers.json') ? JSON.stringify(who) : fs.readFileSync(f, 'utf8');
    assert.match((await say('@fake-one hi')).drop, /not in Venclave/); assert.match((await say('@fake hi')).drop, /Only Fake gets/);

    // 3. Added again under the same name it is another one: the old chat doesn't go to an address it never knew.
    const again = await tab.run({ what: 'add', name: 'Fake One', url, key: KEY });
    assert.equal(again.id, 'fake-one-2'); await nothing(/not in Venclave any more/, 'another with the same name');

    // 4. Another address: the key doesn't go there.
    const other = http.createServer((q, a) => { heard.push(JSON.stringify(q.headers)); a.writeHead(401); a.end('{}'); }), heard = [];
    await new Promise(r => other.listen(0, '127.0.0.1', r));
    // The key goes before the address changes, so no stop in between leaves it beside the new one; a failed save brings it back.
    const { rmSync, renameSync } = fs, order = []; let keyFile, broken = true;
    fs.rmSync = (f, ...more) => { if (String(f).endsWith('fake-one-2.key')) { keyFile = f; order.push('key gone'); } return rmSync(f, ...more); };
    fs.renameSync = (from, to) => { if (String(to).endsWith('fake-one-2.json')) { order.push(keyFile && !fs.existsSync(keyFile) ? 'address' : 'address beside the key'); if (broken) throw new Error('fixture fault'); } return renameSync(from, to); };
    try {
      const failed = await tab.run({ what: 'set', id: 'fake-one-2', field: 'url', value: 'http://127.0.0.1:' + other.address().port });
      assert(!failed.ok); assert.deepEqual(order, ['key gone', 'address']); assert.equal(fs.readFileSync(keyFile, 'utf8'), KEY);
    } finally { broken = false; fs.rmSync = rmSync; fs.renameSync = renameSync; }
    const moved = await tab.run({ what: 'set', id: 'fake-one-2', field: 'url', value: 'http://127.0.0.1:' + other.address().port });
    assert(moved.ok); assert.match(moved.text, /key was deleted/); await nap(200);
    assert(heard.length && !heard.join('').includes(KEY)); assert.equal(tab.status().list.find(p => p.id === 'fake-one-2').word, 'Key needed');
    other.close(); other.closeAllConnections();
    // A slow answer about an old key doesn't count for the new one.
    const late = [], waiting = http.createServer((q, a) => { const old = q.headers.authorization === 'Bearer old-key', end = () => { a.writeHead(old ? 401 : 200); a.end(JSON.stringify({ data: [{ id: 'm', object: 'model' }] })); }; if (old && slowly) late.push(end); else end(); });
    let slowly = false; await new Promise(r => waiting.listen(0, '127.0.0.1', r));
    const swap = await tab.run({ what: 'add', name: 'Swap', url: 'http://127.0.0.1:' + waiting.address().port + '/v1', key: 'new-key' }); assert(swap.ok, swap.error);
    slowly = true; await tab.run({ what: 'key', id: 'swap', key: 'old-key' }); await nap(100); await tab.run({ what: 'key', id: 'swap', key: 'new-key' }); await nap(100); late.forEach(f => f()); await nap(100);
    assert.equal(late.length, 1); assert.equal(tab.status().list.find(p => p.id === 'swap').word, 'Ready'); await tab.run({ what: 'remove', id: 'swap' }); waiting.close(); waiting.closeAllConnections();
    // Addresses.
    for (const [bad, why] of [['http://example.com', /https/], ...['10.evil.com', '127.0.0.1.nip.io', '192.168.evil.com', '172.16.x.com', '169.254.1.1.x.com', '[2001:db8::1]'].map(h => ['http://' + h, /https/]), ['ftp://x.com', /https/], ['https://me:pw@x.com', /without a key/], ['https://x.com/?key=1', /without a key/], ['', /address/]]) { const no = await tab.run({ what: 'add', name: 'X', url: bad, key: KEY }); assert.deepEqual([no.ok, no.field], [false, 'url']); assert.match(no.error, why); }
    for (const bad of ['Claude', 'DeepSeek', 'fake one']) assert.equal((await tab.run({ what: 'add', name: bad, url, key: KEY })).field, 'name', bad);
    const near = ['localhost:11434', '192.168.1.5:80/v1', 'http://[::1]:9', 'http://10.0.0.1', 'nas.local', 'api.x.com/v1'].map(address);
    assert.deepEqual(near, ['http://localhost:11434', 'http://192.168.1.5/v1', 'http://[::1]:9', 'http://10.0.0.1', 'http://nas.local', 'https://api.x.com/v1']);
    assert.deepEqual(['https://10.evil.com', 'https://127.0.0.1.nip.io', 'http://127.0.0.1', 'http://nas'].map(isNear), [false, false, true, true]);
    listState = 401; const no = await tab.run({ what: 'add', name: 'Y', url, key: KEY }); assert.equal(no.field, 'key'); assert(!JSON.stringify(no).includes(KEY)); listState = 200;
    // One that gives no list: its format and a model are asked, and the key isn't asked again.
    listState = 404; const ask = await tab.run({ what: 'add', name: 'Listless', url, key: KEY }); assert.equal(ask.ask, 'format');
    const hand = await tab.run({ what: 'add', name: 'Listless', url, format: 'chat', model: 'my-model' }); assert(hand.ok, hand.error); listState = 200;
    assert.equal((await post(notClaude('listless:my-model'), { model: 'listless:my-model' })).status, 200); assert.equal(seen.at(-1).auth, 'Bearer ' + KEY);

    // 5. One broken file takes nothing else with it, and fields of a later version stay.
    await tab.run({ what: 'models', id: 'listless', model: 'my-model', on: false });
    assert.equal(tab.status().list.find(p => p.id === 'listless').models[0].on, false);
    fs.writeFileSync(path.join(data, 'ProviderList/fake-one-2.json'), '{"name":');
    await tab.run({ what: 'set', id: 'local', field: 'enabled', value: false });
    assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'ProviderList/local.json'), 'utf8')).later, 'kept');

    // A file without an address takes nothing with it either, and can be removed.
    for (const [id, text] of [['empty', '{}'], ['half', '{"enabled":false}'], ['odd', '{"service":"nobody"}']]) {
      const file = path.join(data, 'ProviderList', id + '.json'); fs.writeFileSync(file, text);
      assert.equal(tab.status().list.find(p => p.id === id).word, 'Can\'t be read', id); assert((await tab.run({ what: 'set', id: 'local', field: 'enabled', value: false })).ok);
      assert.equal(fs.readFileSync(file, 'utf8'), text); assert((await tab.run({ what: 'remove', id })).ok); assert(!fs.existsSync(file));
    }
    // The tab names the model that runs, also when the chosen one is hidden.
    const pair = await tab.run({ what: 'add', name: 'Pair', url, key: KEY }), two = () => tab.status().list.find(p => p.id === 'pair'); assert(pair.ok, pair.error); models = ['a', 'b']; await tab.run({ what: 'check', id: 'pair' });
    await tab.run({ what: 'set', id: 'pair', field: 'main', value: 'b' }); assert.equal(two().main, 'b'); await tab.run({ what: 'models', id: 'pair', model: 'b', on: false });
    assert.equal(two().main, 'a'); assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'Providers/providers.json'), 'utf8')).pair.model, 'pair:a'); await tab.run({ what: 'remove', id: 'pair' });

    // 6. After a restart, and while the plugin is stopped.
    const lost = 'fake-one:llama-9';
    plugin.stop(); notClaude(lost, 'stopped'); isClaude('claude-opus-5-6');
    const second = plugin.start(ctx); notClaude(lost, 'starts again'); await second; await nothing(/not in Venclave any more/, 'after a restart');
    const list = plugin.tab().status().list;
    assert.equal(list.find(p => p.id === 'fake-one-2').word, 'Can\'t be read'); assert.equal(list.find(p => p.id === 'listless').on, true);
    assert.equal(fs.readFileSync(path.join(data, 'ProviderList/fake-one-2.json'), 'utf8'), '{"name":', 'left as it is');
    assert((await plugin.tab().run({ what: 'remove', id: 'fake-one-2' })).ok);
    // A file that somebody deletes takes its provider along, and the regular look goes on for the others.
    plugin.stop(); const real = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...more) => real(f, ms === 15000 ? 60 : ms, ...more); logs.length = 0;
    try { await plugin.start(ctx); fs.writeFileSync(path.join(data, 'ProviderList/thrown.json'), JSON.stringify({ name: 'Thrown', url })); await plugin.tab().run({ what: 'set', id: 'local', field: 'enabled', value: false }); fs.rmSync(path.join(data, 'ProviderList/thrown.json')); await new Promise(r => real(r, 500)); } finally { globalThis.setTimeout = real; }
    assert.deepEqual(logs.filter(l => /failed/.test(l)), []); assert(!plugin.tab().status().list.some(p => p.id === 'thrown'));

    // Without a trace that Providers was ever used, no chat is ours: a company's Claude can have any name.
    const { known: knownIn } = require('../plugins/_core/known'), arn = 'arn:aws:bedrock:eu-west-1:1:application-inference-profile/x';
    for (const [name, before, whose] of [['never', {}, null], ['used', { fake: { name: 'Fake' } }, 'earlier']]) {
      const k = knownIn(path.join(work, name + '.json'), before); k.seed([arn]); assert.equal(k.of(arn), whose, name);
    }

    // 7. Claude starts with the plugin off, and then without it. The app has opened a chat before there were plugins.
    plugin.stop(); assert(app.availableCodeModelIds.includes(lost), 'the app goes on knowing it');
    for (const [where, say] of [['../plugins/_core/ProviderGuard', /Fake 1 can't answer: the Providers plugin is off\. Turn it on in Venclave, or pick another model/], ['../plugins/PluginsV2/x', /plugin is not there any more\. Put it back, or pick/]]) {
      guard.stop(); isClaude(lost);   // so it is the guard that does it
      delete globalThis[Symbol.for('venclave.Providers')]; delete globalThis[Symbol.for('venclave.known')];
      const fresh = where.includes('PluginsV2') ? path.join(work, 'a/b') : path.join(__dirname, where);
      globalThis.__claudePlugins.entries.clear(); choose(false); restarted.length = 0; app.availableCodeModelIds = ['claude-opus-5-6'];
      const mine = sessions.get('mine'), claudes = sessions.get('sclaude-opus-5-6'); Object.assign(mine, { model: lost, query: {} }); claudes.query = {};
      await guard.start({ ...always, pluginDir: fresh }); await nap(50);
      assert.deepEqual(restarted, [['mine', lost]], 'only that chat starts again'); assert(app.availableCodeModelIds.includes(lost));
      await nothing(say, where); isClaude('claude-opus-5-6');
      assert.equal((await fetch(notClaude(lost).ANTHROPIC_BASE_URL + '/v1/messages', { method: 'POST', body: '{}' })).status, 403);
      app.setAvailableCodeModels(['claude-opus-5-6']); assert(app.availableCodeModelIds.includes(lost));
      await app.sessionModelSettings.setModel('mine', 'claude-opus-5-6'); assert.deepEqual(restarted.at(-1), ['mine', 'claude-opus-5-6'], 'back to Claude with a new engine');
    }
    assert.deepEqual(logs, []);
    console.log('gone providers ok');
  } finally { plugin.stop(); guard.stop(); service.close(); service.closeAllConnections(); await nap(100); fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
})().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
