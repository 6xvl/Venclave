// NetworkInspector keeps only host and path, never query tokens or fragments.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const base = path.join(os.tmpdir(), 'venclave-netinspectortest-' + process.pid);
fs.rmSync(base, { recursive: true, force: true }); fs.mkdirSync(base, { recursive: true });
const original = async () => ({ status: 200 });
const ctx = { electron: { net: { fetch: original } }, gate: { dataDir: base }, log() {} };
const plugin = require(path.join(__dirname, '..', 'plugins', 'NetworkInspector', 'index.js'));
(async () => {
  plugin.start(ctx);
  await ctx.electron.net.fetch('https://api.example.com/v1/chat?token=SECRET&x=1#frag', { method: 'POST' });
  plugin.stop(ctx);
  assert.equal(ctx.electron.net.fetch, original);
  const line = fs.readFileSync(path.join(base, 'NetworkInspector.jsonl'), 'utf8');
  assert(!line.includes('SECRET'), 'query token leaked');
  assert(!line.includes('frag'), 'fragment leaked');
  assert(line.includes('https://api.example.com/v1/chat'), 'host/path missing');
  console.log('ok   network inspector redacts query and fragment');
  fs.rmSync(base, { recursive: true, force: true });
})().catch(e => { console.error('FAIL ' + e.message); process.exit(1); });
