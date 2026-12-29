// Shared page speaker. A handle stops only its own speech. State is idle, loading, playing,
// done, stopped or error; onstate(state, reason) and onlevel(rms) are optional.
(function () {
  var VERSION = 1, old = window.__VenclaveSpeech;
  if (old && old.version === VERSION && old.next) return;
  if (old) old.leave();

  const voices = Object.freeze([
    Object.freeze({ id: 'buttery', name: 'Buttery', service: 'claude' }),
    Object.freeze({ id: 'system', name: 'System', service: 'system' }),
  ]);
  const limit = 240, silence = 8000;
  let active, serial = 0, state = 'idle', left = false;
  let pending = [], wake, receive, retry, failedId;
  const command = value => {
    if (wake) { const done = wake; wake = null; done(value); }
    else if (value.op === 'pull') pending.push(value);
    else pending = [value];
  };
  const speaker = window.__VenclaveSpeech = {
    version: VERSION, voices, speak,
    next() {
      if (left) return null;
      if (pending.length) return pending.shift();
      return new Promise(resolve => { wake?.(null); wake = resolve; });
    },
    retry: (id, voice) => retry?.(id, voice),
    receive: (id, packet) => receive?.(id, packet), stop: () => {
      retry = null;
      if (failedId !== undefined) { command({ op: 'stop', id: failedId }); failedId = undefined; }
      active?.stop();
    }, get state() { return state; },
    leave() {
      left = true;
      if (window.__VenclaveSpeech === speaker) delete window.__VenclaveSpeech;
      speaker.stop();
      wake?.(null); wake = null; pending = [];
    },
  };

  function words(text) {
    let fence, indented = false, out = [];
    for (const line of Array.from(text).slice(0, 32000).join('').split(/\r?\n/)) {
      const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (fence) {
        if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
      } else if (mark) {
        fence = mark[1]; out.push('Code left out.'); indented = false;
      } else if (/^(?: {4}|\t)\S/.test(line)) {
        if (!indented) out.push('Code left out.');
        indented = true;
      } else {
        if (line.trim()) indented = false;
        if (!/^\s*\[[^\]]+\]:/.test(line)) out.push(line.replace(/^\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+)?(?:\[[ xX]\]\s+)?/, ''));
      }
    }
    return links(out.join('\n'))
      .replace(/<\/?[a-z][^<>]*>|<https?:\/\/[^<>]*>|https?:\/\/[^\s<>]+/gi, ' ')
      .replace(/&(?:nbsp|amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, ' ')
      .replace(/[*_~`]+/g, '')
      .replace(/[^\p{L}\p{M}\p{N}\s\u200c\u200d.,!?;:'’。！？、，；：؟،؛۔…-]/gu, ' ')
      .replace(/[ \t]+/g, ' ').trim();
  }

  // Match delimiters once; an unmatched opener never scans the rest of the input.
  function links(text) {
    const brackets = [], parens = [], ends = new Map(), out = [];
    for (let i = 0; i < text.length; i++) {
      switch (text[i]) {
        case '[': brackets.push(i); break;
        case ']': if (brackets.length) ends.set(brackets.pop(), i); break;
        case '(': parens.push(i); break;
        case ')': if (parens.length) ends.set(parens.pop(), i); break;
        case '\n': parens.length = 0; break;
      }
    }
    for (let i = 0; i < text.length; i++) {
      if (text.startsWith('<!--', i)) {
        const end = text.indexOf('-->', i + 4);
        if (end < 0) break;
        i = end + 2; out.push(' '); continue;
      }
      const end = text[i] === '[' && ends.get(i);
      const target = end && ends.get(end + 1);
      if (target) {
        if (text[i - 1] === '!' && out.at(-1) === '!') out.pop();
        out.push(text.slice(i + 1, end)); i = target;
      }
      else out.push(text[i]);
    }
    return out.join('');
  }

  function pieces(text) {
    if (!/[\p{L}\p{N}]/u.test(text)) return [];
    if (/^[a-zA-Z0-9]+$/.test(text)) return text.match(/.{1,240}/g);
    const result = [], sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });
    const tokens = new Intl.Segmenter(undefined, { granularity: 'word' });
    const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    for (const { segment } of sentences.segment(text)) {
      let part = '';
      const add = word => {
        if (part.length + word.length > limit && part) { result.push(part.trim()); part = ''; }
        part += word;
      };
      for (const { segment: word } of tokens.segment(segment.trim())) {
        if (word.length <= limit) add(word);
        else for (const { segment: letter } of graphemes.segment(word)) add(letter);
      }
      if (part.trim()) result.push(part.trim());
    }
    return result.filter(part => /[\p{L}\p{N}]/u.test(part));
  }

  function ttsUrl(voice, speed, organization) {
    let org;
    try { org = localStorage.getItem('shell:org'); } catch (error) {}
    org ||= organization;
    if (!org) return null;
    return 'wss://claude.ai/api/ws/text_to_speech/text_stream?output_format=opus_48000_32&voice=' + voice +
      '&tts_speed=' + speed.toFixed(2) + '&client_platform=desktop_app&organization_uuid=' + encodeURIComponent(org) + '&speech_backend=claudeai-speech';
  }

  // Callbacks must not interrupt cleanup, even if a caller throws or starts another speak.
  function tell(fn, ...args) { try { fn?.(...args); } catch (error) {} }
  function speak(text, { voice = 'buttery', speed = 1, onstate, onlevel, organization } = {}) {
    const id = ++serial, handle = { stop() { if (serial === id && failedId === id) speaker.stop(); else finish('stopped'); } };
    speaker.stop();
    if (left || serial !== id) return handle;
    active = handle;
    let queue = [], index = 0, timer, meter, ctx, analyser, samples, utterance, synth;
    let request, voicesChanged, nextAt = 0, firstAt = Infinity, pieceAt = 0;
    const nodes = new Set(), live = () => active === handle;
    function sayState(value, reason) { state = value; tell(onstate, value, reason); }
    function finish(value, reason) {
      if (!live()) return;
      active = null;
      clearTimeout(timer); clearInterval(meter);
      queue.length = 0;
      request?.close(); request = null;
      unwatchVoices();
      if (utterance) {
        utterance.onstart = utterance.onend = utterance.onerror = null;
        utterance = null;
        synth.cancel();
      }
      for (const node of nodes) { node.onended = null; node.stop(); node.disconnect(); }
      nodes.clear();
      if (ctx) { ctx.close().catch(() => {}); ctx = analyser = samples = null; }
      sayState(value, reason);
    }
    const fail = reason => finish('error', reason);
    const offline = () => window.navigator?.onLine === false;
    const refused = () => fail(offline() ? 'Claude speech is offline.' : 'Claude speech was refused or could not connect.');
    const wait = reason => { clearTimeout(timer); timer = setTimeout(() => fail(reason), silence); };
    const noAudio = 'Claude speech sent no audio for 8 seconds.';
    const remote = voice === 'added' || !!(voice && typeof voice === 'object' && typeof voice.service === 'string' && typeof voice.id === 'string');
    const selected = remote ? { service: 'added' } : voices.find(item => item.id === voice);
    speed = Number.isFinite(speed) ? Math.max(0.5, Math.min(2, speed)) : 1;
    if (!selected) { fail('Unknown speech voice.'); return handle; }
    queue = pieces(words(typeof text === 'string' ? text : ''));
    text = '';
    if (!queue.length) { finish('done'); return handle; }
    sayState('loading');
    if (!live()) return handle;

    if (selected.service === 'system') {
      synth = window.speechSynthesis;
      if (!synth) fail('No offline system voice is available.');
      else {
        voicesChanged = () => {
          if (!live()) return;
          const local = synth.getVoices().filter(v => v.localService);
          if (local.length) { unwatchVoices(); systemNext(local); }
        };
        synth.addEventListener?.('voiceschanged', voicesChanged);
        wait('No offline system voice is available.');
        voicesChanged();
      }
      return handle;
    }
    if (!remote && offline()) { refused(); return handle; }
    const url = !remote && ttsUrl(voice, speed, organization);
    if (!remote && !url) { fail('Claude speech needs a signed-in organization.'); return handle; }
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      analyser = ctx.createAnalyser();
      samples = new Float32Array(analyser.fftSize);
      analyser.connect(ctx.destination);
      ctx.resume().catch(() => fail('Audio playback could not start.'));
      meter = setInterval(tick, 1000 / 30);
      if (remote) stream(); else fetchPiece();
    } catch (error) { fail('Claude audio could not start.'); }
    return handle;

    function stream() {
      let pulling = false, ended = false, boundary = false, first = true;
      const part = request = {
        close() { receive = null; if (!retry) command({ op: 'stop', id }); },
        pull() {
          if (pulling || ended || nextAt > ctx.currentTime + 0.5 || (boundary && ctx.currentTime < pieceAt)) return;
          pulling = true;
          clearTimeout(timer);
          timer = setTimeout(() => fail('The speech server did not send audio in time.'), 10000);
          command({ op: 'pull', id });
        },
      };
      let piece = 0;
      receive = (sequence, packet) => {
        if (!live() || sequence !== id) return;
        pulling = false; clearTimeout(timer);
        if (packet.error) {
          failedId = id;
          const rest = parts.slice(piece).join('\n');
          retry = (sequence, voice) => { if (sequence === id && serial === id) speak(rest, { voice, speed, onstate, onlevel, organization }); };
          fail(packet.error); return;
        }
        if (packet.done) { ended = true; return; }
        if (packet.boundary) { piece++; boundary = first = true; part.pull(); return; }
        try {
          const channels = Array.from({ length: packet.channels }, (_, ch) => {
            const data = new Float32Array(packet.pcm.length / packet.channels);
            for (let i = 0; i < data.length; i++) data[i] = packet.pcm[i * packet.channels + ch] / 32768;
            return data;
          });
          const at = schedule(channels, packet.rate, first);
          if (first) pieceAt = at;
          first = boundary = false;
          part.pull();
        } catch { fail('Speech audio could not be played.'); }
      };
      part.tick = () => { if (ended && ctx.currentTime >= nextAt) finish('done'); else part.pull(); };
      let remaining = 32000;
      const parts = queue.map(p => { const text = p.slice(0, remaining); remaining -= text.length; return text; }).filter(Boolean);
      command({ op: 'start', id, parts, voice: voice === 'added' ? voice : { service: voice.service, id: voice.id } });
      part.pull();
    }

    function unwatchVoices() {
      if (voicesChanged) synth.removeEventListener?.('voiceschanged', voicesChanged);
      voicesChanged = null;
    }

    // The system synthesizer does not expose PCM for measuring loudness.
    function systemNext(local) {
      if (index === queue.length) { finish('done'); return; }
      try {
        const line = queue[index];
        queue[index++] = '';
        const lang = /\p{Script=Hiragana}|\p{Script=Katakana}/u.test(line) ? 'ja' : /\p{Script=Arabic}/u.test(line) ? 'ar' : '';
        utterance = new window.SpeechSynthesisUtterance(line);
        utterance.voice = local.find(v => lang && v.lang.split('-')[0] === lang) || local.find(v => v.default) || local[0];
        utterance.lang = utterance.voice.lang;
        utterance.rate = speed;
        utterance.onstart = () => { if (live()) { clearTimeout(timer); if (state !== 'playing') sayState('playing'); } };
        utterance.onerror = () => fail('The system voice could not speak.');
        utterance.onend = () => { if (live()) { utterance = null; systemNext(local); } };
        wait('The system voice did not start.');
        synth.speak(utterance);
      } catch (error) { fail('The system voice could not speak.'); }
    }

    function tick() {
      if (!live()) return;
      const now = ctx.currentTime;
      if (now >= firstAt && now < nextAt && ctx.state === 'running') {
        if (state !== 'playing') sayState('playing');
        if (!live()) return;
        if (onlevel) {
          analyser.getFloatTimeDomainData(samples);
          tell(onlevel, Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length));
        }
      }
      if (!live()) return;
      if (remote) { request?.tick(); return; }
      if (request) return;
      // Fetch on completion, unless the completed piece is still ahead of playback.
      if (index < queue.length && (index === 1 || now >= pieceAt)) fetchPiece();
      else if (index === queue.length && now >= nextAt) finish('done');
    }

    function fetchPiece() {
      let ws, decoder, timestamp = 0, audible = false, first = true;
      const part = request = {
        closeSocket() {
          if (!ws) return;
          ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
          try { if (ws.readyState < 2) ws.close(); } catch (error) {}
          ws = null;
        },
        close() {
          part.closeSocket();
          if (decoder && decoder.state !== 'closed') decoder.close();
        },
      };
      const current = () => live() && request === part;
      let line = queue[index];
      queue[index++] = '';
      try {
        decoder = new AudioDecoder({
          output(audio) {
            try {
              if (!current()) return;
              const channels = Array.from({ length: audio.numberOfChannels }, (_, channel) => {
                const frame = new Float32Array(audio.numberOfFrames);
                audio.copyTo(frame, { planeIndex: channel, format: 'f32-planar' });
                if (frame.some(x => Math.abs(x) > 0.0001)) { audible = true; wait(noAudio); }
                return frame;
              });
              const at = schedule(channels, audio.sampleRate, first);
              if (first) { pieceAt = at; first = false; }
            } catch (error) { fail('Claude audio could not be decoded.'); }
            finally { audio.close(); }
          },
          error() { if (current()) fail('Claude audio could not be decoded.'); },
        });
        decoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 });
        ws = new window.WebSocket(url);
        ws.binaryType = 'arraybuffer';
        wait(noAudio);
        ws.onopen = () => {
          try {
            ws.send(JSON.stringify({ type: 'text_chunk', text: line })); line = '';
            ws.send(JSON.stringify({ type: 'close_stream' }));
          } catch (error) { refused(); }
        };
        ws.onerror = refused;
        ws.onclose = event => {
          if (offline() || timestamp === 0 || event.code === 1008) refused();
          else fail('Claude speech closed before the audio was complete.');
        };
        ws.onmessage = async event => {
          if (!current()) return;
          try {
            if (typeof event.data !== 'string') {
              decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp, duration: 20000, data: event.data }));
              timestamp += 20000;
              return;
            }
            let message;
            try { message = JSON.parse(event.data); } catch (error) { return; }
            if (message.error || /error|refus/i.test(message.type || '')) { refused(); return; }
            if (message.type !== 'SpeechComplete') return;
            part.closeSocket();
            await decoder.flush();
            if (!current()) return;
            // A successful but empty stream must not be mistaken for completed playback.
            if (!audible) { part.close(); return; }
            part.close(); request = null;
            clearTimeout(timer);
            if (ctx.state !== 'running') wait('Audio playback could not start.');
            tick();
          } catch (error) { if (current()) fail('Claude audio could not be decoded or played.'); }
        };
      } catch (error) { fail('Claude audio could not start.'); }
    }

    function schedule(channels, rate, first) {
      const size = channels[0].length;
      const buffer = ctx.createBuffer(channels.length, size, rate);
      for (let ch = 0; ch < channels.length; ch++) {
        const data = buffer.getChannelData(ch);
        data.set(channels[ch]);
        if (first || nextAt <= ctx.currentTime) {
          const edge = Math.min(size, Math.round(rate * 0.003));
          for (let i = 0; i < edge; i++) data[i] *= i / edge;
        }
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(analyser);
      const at = nextAt > ctx.currentTime ? nextAt : ctx.currentTime + 0.02;
      source.start(at);
      if (nextAt <= ctx.currentTime) firstAt = at;
      nextAt = at + buffer.duration;
      nodes.add(source);
      source.onended = () => { nodes.delete(source); source.disconnect(); };
      return at;
    }
  }
})();
