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
  seen.push([req.headers.authorization, JSON.parse(text)]);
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
    records.remove('codex-2'); delete accounts['codex-2'];
    assert.match(await send(known.of('codex-2:' + model)), /Work 2/);
    assert.equal(seen.length, 2); assert(fs.existsSync(path.join(work, 'codex-2', 'auth.json')));
  } finally { router.close(); }
  const inventory = () => [{ id: 'codex', name: 'Codex', model, models: [model] }, { id: 'codex-2', provider: 'codex', name: 'Work', model: 'codex-2:' + model, models: ['codex-2:' + model] }];
  const ask = (accounts, used, kind) => advise('medium', 'code', async () => inventory().map((p, i) => ({ ...p, ready: true, windows: [{ label: 'Weekly', used: i ? 20 : used, resets: new Date(Date.now() + (3-i)*3600000).toISOString() }] })), { accounts }, inventory, kind);
  assert.match(await ask(false, 95), /Best: none.*Work.*providers:codex-2/);
  assert.match(await ask(true, 100), /Best: providers:codex-2/);
  assert.match(await ask(true, 19, 'code'), /Work.*providers:codex-2/);
  assert.match(await ask(true, 2), /Best: providers:codex /);
  console.log('accountstest ok');
})().finally(() => { server.close(); fs.rmSync(work, { recursive: true, force: true }); });
