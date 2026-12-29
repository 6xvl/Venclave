// Shared speaker tests: no real network, audio device, voices, or clock.
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const code = fs.readFileSync(`${__dirname}/../plugins/_core/speech.js`, 'utf8');

function page() {
  let now = 0, id = 0;
  const timers = new Map(), sockets = [], decoders = [], contexts = [], nodes = [], utterances = [];
  const timer = repeat => (run, ms) => (timers.set(++id, { run, at: now + ms, repeat: repeat && ms }), id);
  const advance = ms => {
    const end = now + ms;
    while (true) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [key, task] = next;
      now = task.at;
      if (task.repeat) task.at += task.repeat; else timers.delete(key);
      task.run();
    }
    now = end;
  };
  class Socket {
    readyState = 0;
    sent = [];
    constructor(url) { this.url = url; sockets.push(this); }
    send(message) { this.sent.push(JSON.parse(message)); }
    open() { this.readyState = 1; this.onopen(); }
    close() { this.readyState = 3; this.onclose?.({ code: 1000 }); }
    packet(silent, half) { this.onmessage({ data: new Uint8Array([silent ? 0 : 1, half ? 1 : 0]) }); }
    complete() { return this.onmessage({ data: '{"type":"SpeechComplete"}' }); }
  }
  class AudioDecoder {
    constructor(events) { this.events = events; decoders.push(this); }
    configure() { this.state = 'configured'; }
    decode(chunk) { this.events.output({ numberOfChannels: 1, numberOfFrames: chunk.data[1] ? 1500 : 3000, sampleRate: 1000, copyTo: a => a.fill(chunk.data[0] * 0.5), close() {} }); }
    flush() { return Promise.resolve(); }
    close() { this.state = 'closed'; }
  }
  class AudioContext {
    state = 'suspended';
    constructor() { contexts.push(this); }
    get currentTime() { return now / 1000; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createAnalyser() { return { fftSize: 8, connect() {}, getFloatTimeDomainData: a => a.fill(0.5) }; }
    createBuffer(_ch, frames, rate) {
      const data = new Float32Array(frames);
      return { duration: frames / rate, getChannelData: () => data };
    }
    createBufferSource() {
      const src = { connect() {}, disconnect() {}, start: at => { src.at = at; nodes.push(src); }, stop: () => { src.stopped = true; } };
      return src;
    }
  }
  const window = { WebSocket: Socket, AudioContext, navigator: { onLine: true }, SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } }, speechSynthesis: {
    getVoices: () => [{ default: true, lang: 'en-US', localService: false }, { lang: 'ja-JP', localService: true }, { default: true, lang: 'en-GB', localService: true }],
    speak: u => utterances.push(u), cancel() { this.cancelled = true; },
  } };
  const env = vm.createContext({ window, localStorage: { getItem: () => 'org' }, AudioDecoder,
    EncodedAudioChunk: class { constructor(data) { Object.assign(this, data); } },
    setTimeout: timer(false), setInterval: timer(true), clearTimeout: key => timers.delete(key), clearInterval: key => timers.delete(key),
  });
  const load = (src = code) => vm.runInContext(src, env), heard = () => sockets.flatMap(s => s.sent.filter(m => m.type === 'text_chunk').map(m => m.text));
  load();
  return { window, get speaker() { return window.__VenclaveSpeech; }, timers, sockets, decoders, contexts, nodes, utterances, advance, load, heard,
    async piece() { const s = sockets.at(-1); s.open(); s.packet(); await s.complete(); },
    clean() {
      assert.equal(timers.size, 0);
      assert(contexts.every(c => c.state === 'closed'));
      assert(decoders.every(d => d.state === 'closed'));
      assert(sockets.every(s => s.readyState === 3 && !s.onmessage && !s.onopen && !s.onerror && !s.onclose));
    },
  };
}

(async () => {
  const p = page(), states = [], levels = [];
  const handle = p.speaker.speak('First. Second! Third?', { speed: 1.25, onstate: s => states.push(s), onlevel: l => levels.push(l) });
  assert.match(p.sockets[0].url, /voice=buttery&tts_speed=1.25/);
  await p.piece();
  assert.equal(p.nodes[0].buffer.getChannelData(0)[0], 0);
  assert.deepEqual(levels, []);
  p.advance(1000);
  assert(levels.length >= 28 && levels.length <= 31 && levels.every(l => l === 0.5));
  assert.equal(p.sockets.length, 2);
  const second = p.sockets[1]; second.open();
  p.advance(800); second.packet(false, true);
  assert.equal(p.nodes[1].at, p.nodes[0].at + 3, 'first frame plays without waiting for completion');
  p.advance(400); second.packet(false, true);
  assert.equal(p.nodes[2].at, p.nodes[1].at + 1.5);
  await second.complete(); assert.equal(p.sockets.length, 2, 'never fetch two pieces ahead');
  p.advance(900); await p.piece();
  assert.equal(p.nodes[3].at, p.nodes[2].at + 1.5);
  assert.deepEqual(p.heard(), ['First.', 'Second!', 'Third?']);
  p.advance(6500); handle.stop();
  assert.deepEqual(states, ['loading', 'playing', 'done']); p.clean();

  const stop = page();
  stop.speaker.speak('First. Second.'); await stop.piece(); stop.advance(1600);
  const stale = stop.sockets[1].onmessage;
  stop.speaker.stop(); await stale({ data: '{"type":"SpeechComplete"}' });
  assert.equal(stop.speaker.state, 'stopped'); assert(stop.nodes[0].stopped); stop.clean();

  const remote = page(), remoteLevels = [];
  const discarded = remote.speaker.speak('Not this text.', { voice: 'added' });
  remote.speaker.speak('First. Second.', { voice: 'added', onlevel: n => remoteLevels.push(n) });
  discarded.stop();
  const cmd = await remote.speaker.next();
  assert.deepEqual(JSON.parse(JSON.stringify(cmd.parts)), ['First.', 'Second.']);
  assert.equal((await remote.speaker.next()).op, 'pull');
  remote.speaker.receive(cmd.id, { rate: 24000, channels: 1, pcm: new Array(2400).fill(4096) });
  remote.advance(60);
  assert.equal(remote.speaker.state, 'playing'); assert(remoteLevels.length);
  remote.speaker.receive(cmd.id, { boundary: true });
  remote.speaker.receive(cmd.id, { error: 'The speech service stopped.' });
  assert.equal(remote.speaker.state, 'error');
  remote.speaker.retry(cmd.id, 'system');
  assert.equal(remote.utterances[0].text, 'Second.');
  remote.speaker.stop(); remote.clean();

  const quick = page();
  const first = quick.speaker.speak('Discard this.'); quick.speaker.speak('Keep this.'); first.stop();
  await quick.piece(); assert.deepEqual(quick.heard(), ['Keep this.']); quick.speaker.stop(); quick.clean();

  for (const [kind, reason] of [['error', /refused/], ['early', /closed before/], ['silent', /8 seconds/], ['offline', /offline/]]) {
    const q = page(), errors = [];
    q.speaker.speak('First. Second.', { onstate: (s, why) => { if (s === 'error') errors.push(why); } });
    await q.piece(); q.advance(1600);
    const socket = q.sockets.at(-1); socket.open();
    if (kind === 'early') { socket.packet(); socket.close(); }
    else if (kind === 'silent') { socket.packet(true); await socket.complete(); q.advance(8000); }
    else { if (kind === 'offline') q.window.navigator.onLine = false; socket.onerror(); }
    assert.equal(q.speaker.state, 'error'); assert.match(errors[0], reason); assert(q.nodes[0].stopped);
    assert.equal(q.utterances.length, 0); q.clean();
  }

  const reload = page(), before = reload.speaker;
  before.speak('First. Second.'); await reload.piece(); reload.advance(1600);
  reload.load(); assert.equal(reload.speaker, before); // Data-only page refresh.
  reload.load(code.replace('VERSION = 1', 'VERSION = 2'));
  assert.notEqual(reload.speaker, before); before.speak('Do not play.'); reload.clean();
  reload.speaker.speak('Now playing.'); reload.speaker.leave(); assert(!reload.speaker); reload.clean();

  const text = page();
  text.speaker.speak('# **Hello** [the docs](https://example.test/a_(b)).\n```js\nsecret()\n```\n~~~\nsecret again\n~~~\n    indented secret\n- [x] Use `words` &amp; ![the picture][ref].\n[ref]: https://example.test\n> مرحبًا بالعالم؟ نعم!\n日本語です。次の文です！', { voice: 'system' });
  for (let i = 0; i < text.utterances.length; i++) { text.utterances[i].onstart(); text.utterances[i].onend(); }
  const said = text.utterances.map(u => u.text);
  assert.equal(said.join(' '), 'Hello the docs. Code left out. Code left out. Code left out. Use words the picture. مرحبًا بالعالم؟ نعم! 日本語です。 次の文です！');
  assert.equal(text.utterances.at(-1).voice.lang, 'ja-JP');
  assert.equal(text.speaker.state, 'done');
  text.speaker.speak('あ'.repeat(31999) + '。', { voice: 'system' });
  const base = said.length;
  for (let i = base; i < text.utterances.length; i++) text.utterances[i].onend();
  assert.equal(text.utterances.slice(base).map(u => u.text).join(''), 'あ'.repeat(31999) + '。');
  text.speaker.speak('Stop the system.', { voice: 'system' }); text.speaker.leave();
  assert(text.window.speechSynthesis.cancelled); assert.equal(text.utterances.at(-1).onend, null); text.clean();
  text.load();
  for (const input of ['[', '(', '*', '_', '`', '<', 'w'].map(ch => ch.repeat(32000))) {
    const start = performance.now();
    text.speaker.speak(input);
    assert(performance.now() - start < 50, `slow Markdown: ${input[0]}`);
    text.speaker.stop();
  }
  console.log('speech ok');
})().catch(error => { console.error(error); process.exitCode = 1; });
