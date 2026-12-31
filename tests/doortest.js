// The Door plugin with a pretend Claude, over a real pipe.   node doortest.js
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), assert = require('assert');
process.env.VENCLAVE_DOOR_PATIENCE = '200';
const plugin = require('../plugins/Door'), { ask, tree } = require('../plugins/Door/cli');
const ASSETS = 'https://assets-proxy.anthropic.com/claude-ai/v2/assets/v1/';
const nap = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'venclave-door-')), file = path.join(userDir, 'data', 'Door.key.json'), log = [];
  let hangs = false, slow = false, opened = false, attached = 0, foreign = false, broken = false, silent = false, taken = false; const gone = new Set(), sent = [], outside = [], open = new Set(), watched = [], heard = new Set();
  const contents = { id: 1, isDestroyed: () => false, getType: () => 'window', getOSProcessId: () => 7, getURL: () => 'https://claude.ai/chat/secret-id?x=1',
    debugger: { on: (_, f) => heard.add(f), once: (_, f) => gone.add(f), removeListener: (_, f) => gone.delete(f) || heard.delete(f), isAttached: () => foreign || attached > 0, attach() { assert.equal(attached, 0); attached++; }, detach() { attached--; open.clear(); }, sendCommand: async (m, p, session) => { sent.push(m); if (p && !session) outside.push(m); if (m === 'Target.getTargetInfo') return { targetInfo: { targetId: 't' } }; if (m === 'Target.attachToTarget') { if (slow) await new Promise(go => { slow = go; }); opened = true; open.add('s'); return { sessionId: 's' }; } if (m === 'Target.detachFromTarget') return open.delete(p.sessionId); if (m === 'Debugger.getScriptSource') return { scriptSource: 'let x' }; if (m === 'Debugger.enable') for (const f of heard) { f({}, 'Debugger.scriptParsed', { scriptId: '1', url: ASSETS + 'a-1.js' }, session); f({}, 'Debugger.scriptParsed', { scriptId: '2', url: 'https://claude.ai/chat/secret' }, session); f({}, 'Debugger.scriptParsed', { scriptId: '4', url: 'https://claude.ai/secret.js' }, session); f({}, 'Debugger.scriptParsed', { scriptId: '5', url: ASSETS + 'b.js', hasSourceURL: true }, session); f({}, 'CSS.styleSheetAdded', { header: { styleSheetId: '6', sourceURL: ASSETS + 'c.css', isInline: true } }, session); f({}, 'Debugger.scriptParsed', { scriptId: '3', url: ASSETS + 'other.js' }, 'theirs'); } if (m === 'Runtime.callFunctionOn') return p.awaitPromise ? new Promise(() => {}) : {}; if (m === 'Runtime.evaluate') { watched.push(p.expression); if (hangs) return { result: { objectId: '1' } }; return { result: { type: 'object', subtype: 'null', value: null } }; } await nap(5); if (!attached && !foreign) throw new Error('target closed'); if (taken) { for (const f of gone) f(); taken = false; } if (silent) return new Promise(() => {}); if (broken) throw new Error('page gone'); return m === 'Runtime.getHeapUsage' ? { usedSize: 1048576, totalSize: 2097152 } : m === 'Memory.getDOMCounters' ? { nodes: 5, jsEventListeners: 6, documents: 1 } : {}; } } };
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
  // The live view: a page without a sidebar is passed over, a selector stays data, and the time asked for has an end.
  await assert.rejects(ask('watch', file, { seconds: 0 }), /no page of Claude/); assert(sent.includes('Runtime.evaluate')); assert.equal(attached, 0);
  assert(watched.at(-1).endsWith('(0,"",400)'));
  await assert.rejects(ask('watch', file, { seconds: 'x', where: '");alert(1);("' }), /no page/); assert(watched.at(-1).endsWith('(0,"\\");alert(1);(\\"",400)'));
  // Beside an inspector in use it works in a session of its own, and a caller who hangs up, or the plugin going off, ends the work at once.
  sent.length = 0; foreign = true; await assert.rejects(ask('watch', file, { seconds: 1 }), /no page/); await ask('code', file); assert.equal(attached, 0); foreign = false;
  assert(outside.every(m => m.startsWith('Target.')), 'nothing is switched in the shared session: ' + outside); assert.equal(open.size, 0, 'its session is closed');
  await ask('code', file).then(c => assert.deepEqual(c, { files: { 'a-1.js': 'let x' }, of: 1, next: null }));
  // Given up while its session was still opening: that one is closed as soon as it is there.
  opened = false; foreign = slow = true; const early = JSON.parse(fs.readFileSync(file)), q = net.connect(early.pipe, () => q.write(JSON.stringify({ key: early.key, command: 'watch' }) + '\n')); q.on('error', () => {});
  await nap(60); q.destroy(); await nap(20); assert.equal(open.size, 0); slow(); await nap(30); assert(opened, 'it did open'); assert.equal(open.size, 0, 'and was closed'); foreign = slow = false;
  hangs = true; const hung = JSON.parse(fs.readFileSync(file)), s = net.connect(hung.pipe, () => s.write(JSON.stringify({ key: hung.key, command: 'watch', with: { seconds: 30 } }) + '\n')); s.on('error', () => {});
  for (let i = 0; i < 100 && !heard.size; i++) await nap(10); assert.equal(heard.size, 1); await nap(30); assert.equal(attached, 1);
  s.destroy(); for (let i = 0; i < 50 && attached; i++) await nap(10); assert.equal(attached, 0); hangs = false;
  assert(sent.includes('Runtime.callFunctionOn'), 'the page was told to stop'); assert.equal((await ask('pages', file))[0].heapUsed, 1);
  assert.equal(heard.size, 0, 'it listens no longer');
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
