const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { create } = require('../plugins/_core/voices');
const { keys, binding } = require('../plugins/_core/keys');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voicekeys-'));
const first = 'http://127.0.0.1:12345', second = 'http://127.0.0.1:12346';
const old = 'fixture-old-key', next = 'fixture-new-key';
const captured = [];
global.fetch = async (url, opts) => { captured.push([new URL(url).origin, opts.headers.authorization]); return new Response('{}'); };
(async () => {
  for (const [step, file, operation] of [['migrate', '.for', 'renameSync'], ['for-write', '.for.new', 'writeFileSync'], ['for-rename', '.for', 'renameSync'], ['record-write', '.json.new', 'writeFileSync'], ['record-rename', '.json', 'renameSync'], ['key-write', '.key.new', 'writeFileSync'], ['key-rename', '.key', 'renameSync']]) {
    const data = path.join(dir, step), api = create(data);
    await api.add('one', { kind: 'compatible', address: first, model: 'test', key: old });
    if (step === 'migrate') fs.rmSync(path.join(data, 'VoiceKeys', 'one.for'));
    const original = fs[operation]; let injected = false;
    fs[operation] = (...args) => {
      if (!injected && String(args[operation === 'renameSync' ? 1 : 0]).endsWith(file)) { injected = true; throw new Error('fixture fault'); }
      return original(...args);
    };
    try { await assert.rejects(api.change('one', { address: second, key: next })); } finally { fs[operation] = original; }
    assert(injected);
    await api.voices('one');
    assert.deepEqual(captured.at(-1), /^(key|for)-/.test(step) ? [second, undefined] : [first, 'Bearer ' + old]);
    await api.change('one', { address: second, key: next }); await api.voices('one');
    assert.deepEqual(captured.at(-1), [second, 'Bearer ' + next]);
  }
  const store = keys(dir); fs.writeFileSync(path.join(dir, 'legacy.key'), old);
  assert.equal(store.get('legacy', binding('compatible', first)), old);
  assert.equal(store.get('legacy', binding('compatible', second)), '');
  assert.equal(store.get('legacy', binding('other', first)), '');
  // Going back to 0.2.0: it reads the file as it is, and a key typed there works here again.
  const plain = id => fs.readFileSync(path.join(dir, id + '.key'), 'utf8');
  assert.equal(plain('legacy'), old);
  await store.set('legacy', next, binding('compatible', second)); assert.equal(plain('legacy'), next);
  assert.equal(store.get('legacy', binding('compatible', first)), '');
  fs.writeFileSync(path.join(dir, 'legacy.key'), 'fixture-typed-in-0.2.0');
  assert.equal(store.get('legacy', binding('compatible', first)), 'fixture-typed-in-0.2.0');
  assert.equal(store.get('legacy', binding('compatible', second)), '');
  assert(!fs.readFileSync(path.join(dir, 'legacy.for'), 'utf8').includes('fixture'), 'no key beside the key');
  store.drop('legacy'); assert.deepEqual(fs.readdirSync(dir).filter(f => f.startsWith('legacy')), []);
  console.log('voice key binding ok');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
