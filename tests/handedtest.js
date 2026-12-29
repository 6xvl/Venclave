const fs = require('fs'), path = require('path'), assert = require('node:assert/strict');
const { handed } = require('../plugins/Providers/handed'), { keys } = require('../plugins/Providers/keys');
const folder = fs.mkdtempSync(path.join(require('os').tmpdir(), 'handed-'));
let on = true;
const safe = { isEncryptionAvailable: () => on, encryptString: s => Buffer.from(s).reverse(), decryptString: b => Buffer.from(b).reverse().toString() };
const list = { 'claude-2': { provider: 'claude', folder: 'C:\\one' }, 'claude-3': { provider: 'claude', folder: 'C:\\two' }, groq: { service: 'groq' } };
const LOGIN = 'sk-ant-oat01-' + 'fake_Login-'.repeat(8);
(async () => {
  const store = keys(folder), it = handed(store, { read: id => list[id] }, safe);
  assert.equal(it.get('claude-2'), '');
  await it.set('claude-2', LOGIN.slice(0, 40) + '\r\n  ' + LOGIN.slice(40) + '\n');
  assert.equal(it.get('claude-2'), LOGIN); assert.equal(it.get('claude-3'), ''); assert.equal(it.get('groq'), '');
  assert(!fs.readFileSync(path.join(folder, 'claude-2.key'), 'utf8').includes(LOGIN));
  for (const bad of ['', 'sk-ant-api03-' + 'x'.repeat(40), LOGIN + '"', 'sk-ant-oat01-short'])
    await assert.rejects(it.set('claude-2', bad), e => /setup-token/.test(e.message) && !e.message.includes('xxx'));
  await assert.rejects(it.set('groq', LOGIN), /address/);
  list['claude-2'].folder = 'C:\\other'; assert.equal(it.get('claude-2'), '', 'it stays with its folder'); list['claude-2'].folder = 'C:\\one';
  fs.writeFileSync(path.join(folder, 'claude-2.key'), 'broken'); safe.decryptString = () => { throw Error('no'); }; assert.equal(it.get('claude-2'), '');
  on = false; await assert.rejects(it.set('claude-3', LOGIN), /encrypt/);
  console.log('handedtest ok');
})().finally(() => fs.rmSync(folder, { recursive: true, force: true }));
