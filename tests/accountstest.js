const assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), http = require('http');
const { made } = require('../plugins/Providers/own');
const { open } = require('../plugins/Providers/router');
const { advise } = require('../plugins/SmartRouter');
const work = fs.mkdtempSync(path.join(require('os').tmpdir(), 'accounts-'));
const records = require('../plugins/Providers/records').records(path.join(work, 'list'), id => id === 'codex');
const known = require('../plugins/_core/known').known(path.join(work, 'known.json'));
const model = 'gpt-6.2-sol', seen = [];
const server = http.createServer(async (req, res) => {
  let text = ''; for await (const part of req) text += part;
  seen.push([req.headers.authorization, JSON.parse(text), req.headers['session-id']]);
  res.writeHead(429).end('{}');
});
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  records.write('codex', { enabled: false });
  assert.deepEqual(records.read('codex'), { enabled: false });
  assert.throws(() => records.write('bad', { provider: 'codex', folder: '..', url: 'https://bad.example' }));
  const accounts = {}, kept = {};
  for (const n of [2, 3]) {
    const id = 'codex-' + n, folder = path.join(work, id);
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'models_cache.json'), JSON.stringify({ models: [{ visibility: 'list', slug: model, display_name: model }] }));
    const record = records.write(id, { provider: 'codex', name: 'Work ' + n, folder });
    const p = accounts[id] = made(id, record);
    assert.throws(() => p.headers(), new RegExp(record.name));
    fs.writeFileSync(path.join(folder, 'auth.json'), JSON.stringify({ tokens: { access_token: id, account_id: id } }));
    p.url = `http://127.0.0.1:${server.address().port}`;
    assert.equal(p.main, id + ':' + model);
  }
  known.remember(accounts, {});
  const router = await open(accounts, () => '', kept, () => {}, id => known.providers()[id]?.name);
  try {
    const send = async id => (await fetch(router.env(id).ANTHROPIC_BASE_URL + '/v1/messages', { method: 'POST', headers: { authorization: 'Bearer ' + kept.secret, 'x-claude-code-session-id': 'same' }, body: JSON.stringify({ model: id + ':' + model, messages: [{ role: 'user', content: id }] }) })).text();
    const replies = await Promise.all(Object.keys(accounts).map(send));
    assert.match(replies[0], /Work 2/); assert.match(replies[1], /Work 3/);
    assert.equal(new Set(seen.map(([, b]) => b.prompt_cache_key)).size, 2);
    for (const [auth, b] of seen) { assert.equal(b.model, model); assert(JSON.stringify(b.input).includes(auth.slice(7))); }
    // Without its own name in every request Codex reads the whole chat again each time, and that is paid.
    for (const [, b, kept] of seen) { assert.match(kept, /^[0-9a-f]{32}$/); assert.equal(kept, b.prompt_cache_key); }
    const before = seen.length, user = content => ({ role: 'user', content }), talk = (system, messages, chat) => fetch(router.env('codex-3').ANTHROPIC_BASE_URL + '/v1/messages', { method: 'POST', headers: { authorization: 'Bearer ' + kept.secret, ...(chat && { 'x-claude-code-session-id': chat }) }, body: JSON.stringify({ model: 'codex-3:' + model, system, messages }) }).then(r => r.text());
    const more = [user('hi'), { role: 'assistant', content: 'yes' }, user('go on')], long = [...more, { role: 'assistant', content: 'x'.repeat(70000) }, user('and now')];
    for (const [system, messages, chat] of [['RULES', more.slice(0, 1)], ['RULES', more], ['RULES', long], ['RULES', [user('another job')]], ['RULES', more, 'same'], ['', more.slice(0, 1)]]) await talk(system, messages, chat);
    const [one, two, large, other, chat, bare] = seen.splice(before);
    assert.match(one[2], /^[0-9a-f]{32}$/, 'a helper says no chat, and still has a name');
    assert.deepEqual([two[2], large[2]], [one[2], one[2]], 'the same all through its talk, also when that gets large');
    assert.equal(new Set([one, other, chat, bare].map(s => s[2])).size, 4, 'and nobody else has it');
    assert.equal(one[1].input[0].role, 'developer'); assert.equal(one[1].input[0].content[0].text, 'RULES'); assert(!one[1].instructions.includes('RULES') && one[1].instructions);
    assert.deepEqual([bare[1].instructions, bare[1].input.length], ['', 1]);
    const plain = require('../plugins/Providers/shapes/responses').ask({ model, system: 'RULES', messages: [{ role: 'user', content: 'hi' }] }, {});
    assert.deepEqual([plain.instructions, plain.input.length, 'prompt_cache_key' in plain], ['RULES', 1, false], 'other services get what they got');
    const third = accounts['codex-3']; accounts['codex-3'] = { ...third, keeps: undefined };
    await talk('RULES', [user('hi')], 'same'); accounts['codex-3'] = third;
    const [old] = seen.splice(before);
    assert.deepEqual([old[2], old[1].prompt_cache_key, old[1].instructions, old[1].input.length], [undefined, 'codex-3:same', 'RULES', 1], 'a service that keeps nothing gets what it got');
    records.remove('codex-2'); delete accounts['codex-2'];
    assert.match(await send(known.of('codex-2:' + model)), /Work 2/);
    assert.equal(seen.length, 2); assert(fs.existsSync(path.join(work, 'codex-2', 'auth.json')));
  } finally { router.close(); }
  const inventory = () => [{ id: 'codex', name: 'Codex', model, models: [model] }, { id: 'codex-2', provider: 'codex', name: 'Work', model: 'codex-2:' + model, models: ['codex-2:' + model] }];
  const ask = (accounts, used, kind, other = 20, first = 3, second = 2) => advise('medium', 'code', async () => inventory().map((p, i) => ({ ...p, ready: true, windows: [{ label: 'Weekly', used: i ? other : used, resets: new Date(Date.now() + (i ? second : first)*3600000).toISOString() }] })), { accounts }, inventory, kind);
  assert.match(await ask(false, 95), /Best: none.*Work.*providers:codex-2/);
  assert.match(await ask(true, 100), /Best: providers:codex-2/);
  assert.match(await ask(true, 19, 'code', 20, 30), /Work.*providers:codex-2/);
  assert.match(await ask(true, 2), /Best: providers:codex /);
  for (const kind of ['code', undefined]) { assert.match(await ask(true, 0, kind, 60, 150, 1), /providers:codex-2/, 'a week that ends in an hour goes first'); assert.doesNotMatch(await ask(true, 0, kind, 60, 150, 140), /codex-2/); }
  console.log('accountstest ok');
})().finally(() => { server.close(); fs.rmSync(work, { recursive: true, force: true }); });
