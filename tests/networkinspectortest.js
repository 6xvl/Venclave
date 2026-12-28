// NetworkInspector keeps only host and path, never query tokens or fragments, and stops logging even if wrapped.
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
  const file = path.join(base, 'NetworkInspector.jsonl');
  let line = fs.readFileSync(file, 'utf8');
  assert(!line.includes('SECRET'), 'query token leaked');
  assert(!line.includes('frag'), 'fragment leaked');
  assert(line.includes('https://api.example.com/v1/chat'), 'host/path missing');

  plugin.start(ctx);
  const wrapped = ctx.electron.net.fetch;
  ctx.electron.net.fetch = (...args) => wrapped(...args);
  plugin.stop(ctx);
  await ctx.electron.net.fetch('https://api.example.com/after?token=SECRET');
  line = fs.readFileSync(file, 'utf8').trim().split('\n');
  assert.equal(line.length, 1, 'logging continued after being wrapped by another plugin');
  ctx.electron.net.fetch = original;
  console.log('ok   network inspector redacts and stops under a wrapper');
  fs.rmSync(base, { recursive: true, force: true });
})().catch(e => { console.error('FAIL ' + e.message); process.exit(1); });
