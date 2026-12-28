// The Door plugin with a pretend Claude, over a real pipe.   node doortest.js
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), assert = require('assert');
process.env.VENCLAVE_DOOR_PATIENCE = '200';
const plugin = require('../plugins/Door'), { ask, tree } = require('../plugins/Door/cli');
const nap = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'venclave-door-')), file = path.join(userDir, 'data', 'Door.key.json'), log = [];
  let attached = 0, foreign = false, broken = false, silent = false, taken = false; const gone = new Set(), sent = [];
  const contents = { id: 1, isDestroyed: () => false, getType: () => 'window', getOSProcessId: () => 7, getURL: () => 'https://claude.ai/chat/secret-id?x=1',
    debugger: { once: (_, f) => gone.add(f), removeListener: (_, f) => gone.delete(f), isAttached: () => foreign || attached > 0, attach() { assert.equal(attached, 0); attached++; }, detach() { attached--; }, sendCommand: async m => { sent.push(m); await nap(5); if (!attached && !foreign) throw new Error('target closed'); if (taken) { for (const f of gone) f(); taken = false; } if (silent) return new Promise(() => {}); if (broken) throw new Error('page gone'); return m === 'Runtime.getHeapUsage' ? { usedSize: 1048576, totalSize: 2097152 } : m === 'Memory.getDOMCounters' ? { nodes: 5, jsEventListeners: 6, documents: 1 } : {}; } } };
  const ctx = { userDir, log: x => log.push(x), electron: { app: { getVersion: () => '1', getAppMetrics: () => [{ pid: 7, type: 'Tab' }] }, webContents: { getAllWebContents: () => [contents] } } };
  const up = async () => { plugin.start(ctx); for (let i = 0; i < 100 && !fs.existsSync(file); i++) await nap(10); };
  await up();
  assert.equal((await ask('ping', file)).version, '1');
  const [p] = await ask('pages', file); assert.equal(p.heapUsed, 1); assert.equal(p.claude, true); assert(!JSON.stringify(p).includes('secret-id'));
  assert.equal(attached, 0); assert(!sent.includes('HeapProfiler.collectGarbage')); await ask('cleaned', file); assert(sent.includes('HeapProfiler.collectGarbage'));
  broken = true; assert.equal((await ask('pages', file))[0].error, 'page gone'); assert.equal(attached, 0); broken = false;
  silent = true; assert.match((await ask('pages', file))[0].error, /does not answer/); assert.equal(attached, 0, 'let go of'); silent = false;
  for (const r of await Promise.all([1, 2, 3].map(() => ask('pages', file)))) assert.equal(r[0].heapUsed, 1);
  taken = true; await ask('pages', file); assert.equal(attached, 1, 'the one that took over keeps it'); attached = 0; assert.equal(gone.size, 0);
  foreign = true; await ask('pages', file); assert.equal(attached, 0, 'an inspector in use is left alone'); foreign = false;
  for (const bad of ['nothing', 'constructor', '__proto__']) await assert.rejects(ask(bad, file), /commands:/);
  // Without the key: no answer at all.
  const door = JSON.parse(fs.readFileSync(file)), raw = text => new Promise(r => { let got = ''; const s = net.connect(door.pipe, () => s.write(text)); s.on('data', d => got += d); s.on('error', () => {}); s.on('close', () => r(got)); });
  for (const text of ['{"command":"ping"}\n', '{"key":"x","command":"ping"}\n', 'null\n', 'junk\n', '{"key":{"toString":1,"valueOf":1}}\n', '{"key":[1]}\n', 'x'.repeat(5000)]) assert.equal(await raw(text), '');
  assert.equal((await ask('ping', file)).version, '1');
  // Off: closed and the key is gone. On again: another key.
  plugin.stop(); assert(!fs.existsSync(file)); await assert.rejects(ask('ping', file), /not open/); await assert.rejects(new Promise((y, n) => net.connect(door.pipe, y).on('error', n)));
  await up(); assert.notEqual(JSON.parse(fs.readFileSync(file)).key, door.key); plugin.stop(); plugin.stop();
  const all = [{ pid: 1, parent: 0, name: 'c', ram: 5 }, { pid: 2, parent: 1, name: 'c', chat: true, ram: 10 }, { pid: 3, parent: 2, name: 'node', ram: 4 }, { pid: 4, parent: 3, name: 'node', ram: 2 }, { pid: 9, parent: 0, name: 'other', ram: 99 }];
  assert.deepEqual(tree(all, 1, { 1: 'main' }).map(r => [r.kind, r.ram, r.helpers, r.helpersRam]), [['chat', 10, 2, 6], ['main', 5, 0, 0]]);
  assert.equal(tree([{ pid: 1, parent: 5, ram: 1 }, { pid: 2, parent: 1, ram: 1 }, { pid: 3, parent: 2, ram: 1 }, { pid: 2, parent: 3, ram: 1 }], 1, {}).length, 2, 'ids in a ring');
  assert.deepEqual(log, []); fs.rmSync(userDir, { recursive: true }); console.log('door ok');
})().catch(e => { console.log(e.stack.slice(0, 700)); process.exit(1); });
