const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const tab = require('../plugins/Providers/tab'), { records } = require('../plugins/Providers/records');
const { create } = require('../plugins/_core/voices');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'engineshere-'));
const store = records(work, () => false), requests = [];
const server = http.createServer((req, res) => {
  const [, engine, , ...parts] = req.url.split('/'), endpoint = parts.join('/');
  const end = data => res.end(JSON.stringify(data));
  if (engine === '8000') return end(endpoint === 'models' ? { data: [{ id: 'ambiguous' }] } : { voices: ['Alice'] });
  if (engine === '1234' || engine === '9931') return endpoint === 'models' ? end({ data: [{ id: 'my-chat' }] }) : res.writeHead(404).end();
  if (engine === '5001') return res.end('<html>rubbish');
  res.writeHead(404).end();
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const fetchHere = fetch;
  global.fetch = (where, options) => {
    const url = new URL(where);
    assert.equal(url.hostname, '127.0.0.1'); requests.push([url.port, url.pathname]);
    return fetchHere(`http://127.0.0.1:${server.address().port}/${url.port}${url.pathname}`, options);
  };
  const builtIn = { local: require('../plugins/Providers/providers/ollama') };
  const ui = tab({ builtIn, providers: {}, records: store, keys: { get: () => '' }, states: new Map(), known: { providers: () => ({}) },
    keyOf: () => '', keyInFile: () => false, build() {}, show() {}, chats: () => 0 });
  store.write('existing', { name: 'Existing', url: 'http://localhost:9931' });
  ui.status(); assert.equal(requests.length, 0);
  const found = await ui.run({ what: 'discover' });
  assert.equal(found.ok, true); assert.deepEqual(found.engines.map(r => r.name), ['LM Studio']);
  assert(!requests.some(([port]) => ['11434', '9931'].includes(port)));
  const added = await ui.run({ what: 'addEngine', url: found.engines[0].address }); assert.equal(added.ok, true);
  assert.equal(store.read(added.id).seen.models[0].id, 'my-chat');
  assert.equal((await ui.run({ what: 'addEngine', url: found.engines[0].address })).ok, false);
  const voice = create(work);
  assert.deepEqual((await voice.look()).map(r => r.name), ['Speaches']);
  console.log('local engines ok');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => {
  server.closeAllConnections(); server.close(); fs.rmSync(work, { recursive: true, force: true });
});
