// No Electron or network outside this process; all requests go to this fixture.
const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { create } = require('../plugins/_core/voices');
const { sameAddress } = require('../plugins/_core/engines-here');
const failure = require('../plugins/_core/voice-failure');
const queue = require('../plugins/_core/Notices/queue');
// The loader of Venclave 0.2.1 gives no queue: the plugins find it themselves, but only when the host has started it.
globalThis.__claudePlugins = { dir: path.join(__dirname, '../plugins'), entries: new Map() };
const stopped = () => { failure.show({ slot: 'old', name: 'Local', problem: { code: 'off' } }); return queue.visible().filter(n => n.slot === 'old').length; };
assert.equal(stopped(), 0); globalThis.__claudePlugins.entries.set('Notices', { started: true }); assert.equal(stopped(), 1); failure.drop('old');
globalThis.__claudePlugins = { noticeQueue: () => queue };
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'voices-'));
const key = 'fixture-key-never-show-0810';
const pcm = Buffer.from([3, 0, 4, 0]);
const wav = Buffer.alloc(44 + pcm.length);
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(24000, 24);
wav.writeUInt32LE(48000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(pcm.length, 40); pcm.copy(wav, 44);
const calls = [];
let at;
const server = http.createServer(async (req, res) => {
  if (req.method === 'GET') { res.end(JSON.stringify({ voices: ['Alice', key, '<script>'] })); return; }
  let body = ''; for await (const chunk of req) body += chunk;
  const { input, voice, response_format, speed } = JSON.parse(body);
  calls.push({ input, voice, response_format, speed, authorized: req.headers.authorization === `Bearer ${key}` });
  const status = { key: 401, credits: 402, limit: 429, off: 503, gone: 404 }[input];
  if (status) { res.writeHead(status, { 'retry-after': '5' }); res.end(key); return; }
  if (input === 'redirect') { res.writeHead(302, { location: at + '/never' }); res.end(); return; }
  if (input === 'endless') { res.writeHead(200, { 'content-type': 'audio/pcm' }); res.write(pcm); return; }
  if (input === 'wav' && response_format === 'pcm') { res.writeHead(415); res.end(); return; }
  if (input === 'wav') { res.writeHead(200, { 'content-type': 'audio/wav' }); res.write(wav.subarray(0, 5)); setTimeout(() => res.end(wav.subarray(5)), 10); return; }
  if (input === 'wrong') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(key); return; }
  if (input === 'oversize') { res.writeHead(200, { 'content-type': 'audio/pcm', 'content-length': '28800002' }); res.flushHeaders(); return; }
  res.writeHead(200, { 'content-type': 'audio/pcm', ...(input === 'cut' && { 'content-length': 8 }) });
  if (input === 'slow') { res.write(pcm.subarray(0, 1)); setTimeout(() => res.end(pcm.subarray(1)), 10); }
  else if (input === 'cut') { res.write(pcm); setTimeout(() => res.destroy(), 10); }
  else res.end(pcm);
});
const read = async it => { const out = []; for await (const frame of it) if (frame.pcm) out.push(...frame.pcm); return out; };
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  at = 'http://127.0.0.1:' + server.address().port;
  const voice = create(data, { wait: 120 });
  await voice.add('local', { kind: 'compatible', address: at + '/v1', key, model: 'a' });
  await voice.add('other', { kind: 'compatible', address: at, model: 'b' });
  voice.choose('local', 'Alice', 1.2);
  assert.deepEqual((await voice.voices('local')).map(v => v.id), ['Alice']);
  const speak = (input, signal) => voice.speak([input], 'added', signal);
  for (const input of ['pcm', 'wav', 'slow']) assert.deepEqual(await read(speak(input)), [3, 4]);
  assert.equal(calls[0].authorized, true); assert.equal(calls[0].speed, 1.2);
  assert.deepEqual(calls.filter(c => c.input === 'wav').map(c => c.response_format), ['pcm', 'wav']);
  assert.deepEqual(await read(voice.test('added')), [3, 4]);
  for (const input of ['key', 'credits', 'limit', 'off', 'gone', 'cut', 'wrong', 'endless', 'oversize', 'redirect']) {
    await assert.rejects(read(speak(input)), error => {
      assert(!JSON.stringify(error).includes(key)); assert(!error.message.includes(key));
      if (['key', 'credits', 'limit', 'off', 'gone', 'cut'].includes(input)) assert.equal(error.code, input);
      if (input === 'limit') assert(error.retryAt > Date.now());
      return true;
    });
  }
  const controller = new AbortController(), stopped = speak('endless', controller.signal);
  await stopped.next(); const waiting = stopped.next(); controller.abort(); assert((await waiting).done);
  const pieces = voice.speak(['pcm', 'slow'], 'added'); await pieces.next();
  voice.choose('other', 'Bob', 0.8);
  assert((await pieces.next()).value.boundary); assert.deepEqual(await read(pieces), [3, 4]);
  assert.deepEqual([calls.at(-1).voice, calls.at(-1).speed], ['Bob', 0.8]);
  const removed = speak('endless'); await removed.next(); const reading = removed.next(); voice.remove('other');
  await assert.rejects(reading, { code: 'gone' });
  assert(!JSON.stringify(voice.list()).includes(key));
  for (const file of fs.readdirSync(data, { recursive: true }).filter(f => f.endsWith('.json'))) assert(!fs.readFileSync(path.join(data, file), 'utf8').includes(key));
  const problem = failure.failure(Object.assign(new Error(key), { code: 'credits' }));
  failure.show({ slot: 'fixture', name: 'Local', problem });
  failure.show({ slot: 'fixture', name: 'Local', problem });
  assert.equal(queue.visible().length, 1); assert(!JSON.stringify(queue.visible()).includes(key)); failure.drop('fixture');
  assert(sameAddress('http://localhost:8000', 'http://[::1]:8000/v1'));
  console.log('voice services ok');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => {
  server.closeAllConnections(); server.close(); fs.rmSync(data, { recursive: true, force: true });
});
