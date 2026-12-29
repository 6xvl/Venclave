const fs = require('fs'), path = require('path');
const { address, isNear } = require('./address');
const { store, ID, text } = require('./records');
const { keys, checked, binding } = require('./keys');
const discovery = require('./engines-here');
const notices = require('./voice-failure');
const { reasons } = require('./_voices/compatible');
const name = text(300), speedOK = n => Number.isFinite(n) && n >= 0.7 && n <= 1.5;
const idOK = id => typeof id === 'string' && ID.test(id);
const timeout = 'The speech server did not send audio in time.';
const tooLong = 'The speech server sent too much audio.';
const invalid = 'The speech server sent invalid audio.';
const maxSeconds = 600;

function services() {
  const found = new Map();
  const folder = path.join(__dirname, '_voices');
  for (const file of fs.readdirSync(folder)) {
    if (!/^[a-z][a-z0-9-]*\.js$/.test(file)) continue;
    try {
      const s = require(path.join(folder, file));
      if (idOK(s.id) && name(s.name) && Array.isArray(s.needs) && s.needs.every(n => ['key', 'address', 'model'].includes(n)) &&
          Number.isSafeInteger(s.limit) && s.limit > 0 && typeof s.speak === 'function' && typeof s.voices === 'function') found.set(s.id, s);
    } catch {} // A broken service must not prevent the others from loading.
  }
  return found;
}

function abortable(promise, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

function create(data, { wait = 8000 } = {}) {
  const running = new Map();
  let lastGood;
  const problems = new Map();
  const kinds = services(), secret = keys(path.join(data, 'VoiceKeys'));
  const records = store(path.join(data, 'VoiceList'), (_id, r) => {
    if (!r || !kinds.has(r.kind)) return 'service';
    if (!name(r.name)) return 'name';
    if (r.address !== undefined) { try { if (address(r.address) !== r.address) return 'address'; } catch { return 'address'; } }
    if (r.voice !== undefined && !name(r.voice)) return 'voice';
    if (r.model !== undefined && !name(r.model)) return 'model';
    return '';
  }, undefined, 'voice service');
  const prefs = store(path.join(data, 'VoiceSettings'), (_id, r) =>
    r && idOK(r.service) && name(r.voice) && speedOK(r.speed) ? '' : 'voice choice');
  const chosen = () => { const value = prefs.read('chosen'); return value?.broken ? null : value; };
  const get = id => {
    const r = idOK(id) && records.read(id);
    if (!r || r.broken) throw Object.assign(new Error('This voice service is not available.'), { code: 'gone' });
    return r;
  };
  const bound = record => binding(record.kind, record.address);
  const save = async (id, change, before = {}) => {
    if (!idOK(id) || !change || typeof change !== 'object') throw new Error('Not saved: invalid voice service.');
    const next = { ...before };
    for (const k of ['kind', 'name', 'address', 'model', 'voice']) if (Object.hasOwn(change, k)) next[k] = change[k];
    const kind = kinds.get(next.kind);
    if (!kind) throw new Error('Not saved: unknown voice service.');
    next.name ??= kind.name;
    if (next.address !== undefined) next.address = address(next.address);
    const previous = before.kind ? secret.get(id, bound(before), true) : '';
    const moved = before.kind && bound(before) !== bound(next);
    const key = change.key === '' ? '' : change.key === undefined ? (moved ? '' : previous) : checked(change.key);
    if (kind.needs.some(k => !(k === 'key' ? key : next[k]))) throw new Error('Not saved: the voice service needs more details.');
    if (key && Object.values(next).some(v => typeof v === 'string' && v.includes(key))) throw new Error('Put the key only in the key field.');
    if (!name(next.name) || (next.model !== undefined && !name(next.model))) throw new Error('Not saved: invalid voice service details.');
    try {
      records.write(id, next);
      if (change.key !== undefined && key) await secret.set(id, key, bound(next));
      else if (change.key === '' || moved) secret.drop(id);
      problems.delete(id);
    } catch { throw new Error('The voice service could not be saved.'); }
  };
  function selection(value) {
    const pick = value === 'added' ? chosen() : value;
    if (!pick || !name(pick.id ?? pick.voice)) throw new Error('Choose a voice for this service first.');
    const voice = pick.id ?? pick.voice, service = pick.service, record = get(service), key = secret.get(service, bound(record));
    if (key && voice.includes(key)) throw new Error('The voice name is not valid.');
    const preference = chosen();
    return { service, record, key, voice, speed: pick.speed ?? preference?.speed ?? 1 };
  }
  function stream(parts, voice, signal = new AbortController().signal) {
    selection(voice);
    if (!Array.isArray(parts) || !parts.length || parts.length > 32000 || parts.some(p => typeof p !== 'string' || !p.length) ||
        parts.reduce((n, p) => n + p.length, 0) > 32000) throw new Error('Speech takes at most 32,000 characters.');
    return (async function* () {
      let seconds = 0;
      for (const part of parts) {
        const { service: id, record, key, voice: spoken, speed } = selection(voice), service = kinds.get(record.kind);
        if (service.needs.some(k => !(k === 'key' ? key : record[k]))) throw Object.assign(new Error('The voice service needs more details.'), { code: key ? 'other' : 'key' });
        let rest = part;
        while (rest) {
          let end = Math.min(service.limit, rest.length);
          if (end < rest.length && /[\uD800-\uDBFF]/.test(rest[end - 1])) end = end === 1 ? 1 : end - 1;
          const text = rest.slice(0, end); rest = rest.slice(end);
          const work = new AbortController(), stop = AbortSignal.any([signal, work.signal]);
          const calls = running.get(id) || new Set();
          running.set(id, calls); calls.add(work);
          let feed, timer, sent = false;
          try {
            stop.throwIfAborted();
            feed = service.speak({ text, voice: spoken, speed: speedOK(speed) ? speed : 1, language: undefined,
              address: record.address, model: record.model, key, signal: stop });
            while (!stop.aborted) {
              timer = setTimeout(() => work.abort(), wait);
              const { value, done } = await abortable(feed.next(), stop);
              clearTimeout(timer);
              if (done) break;
              const { rate, channels, pcm } = value || {};
              if (!Number.isInteger(rate) || rate < 8000 || rate > 48000 || ![1, 2].includes(channels) ||
                  !(pcm instanceof Int16Array) || !pcm.length || pcm.length % channels) throw new Error(invalid);
              seconds += pcm.length / channels / rate;
              if (seconds > maxSeconds + 1e-8) throw new Error(tooLong);
              sent = true;
              const step = Math.floor(rate / 10) * channels;
              for (let j = 0; j < pcm.length && !stop.aborted; j += step) {
                yield { rate, channels, pcm: pcm.slice(j, j + step) };
              }
            }
            stop.throwIfAborted();
            if (!sent) throw new Error('The speech server sent no audio.');
          } catch (e) {
            if (signal.aborted) return;
            const safe = [invalid, tooLong, 'The speech server sent no audio.', ...Object.values(reasons)];
            const problem = notices.failure(e, work.signal.aborted ? 'off' : sent ? 'cut' : 'other');
            if (work.signal.reason?.code === 'gone') Object.assign(problem, notices.failure(work.signal.reason));
            problems.set(id, problem.reason);
            throw Object.assign(new Error(problem.code === 'off' && work.signal.aborted ? timeout : safe.includes(e?.message) ? e.message : problem.reason), problem, { serviceName: record.name });
          } finally {
            calls.delete(work); if (!calls.size) running.delete(id);
            clearTimeout(timer); work.abort();
            if (feed?.return) Promise.resolve(feed.return()).catch(() => {});
          }
          if (signal.aborted) return;
        }
        problems.delete(id);
        lastGood = { service: id, id: spoken };
        // Playback uses this boundary to request no more than one piece ahead.
        yield { boundary: true };
      }
    })();
  }
  const api = {
    list: () => ({ kinds: [...kinds.values()].map(s => ({ id: s.id, name: s.name, needs: [...s.needs], paid: s.id !== 'compatible' })),
      services: records.ids().flatMap(id => {
        const r = records.read(id);
        if (!r || r.broken) return [];
        const { kind, name, address, model } = r, paid = kind !== 'compatible' || !address || !isNear(address);
        return [{ id, kind, name, address, model, paid, hasKey: !!secret.get(id, bound(r)), reason: problems.get(id) || (kinds.get(kind).needs.includes('key') && !secret.get(id, bound(r)) ? 'Needs a key.' : ''), voice: r.voice, ai: true }];
      }), chosen: chosen() }),
    async add(id, value) {
      if (idOK(id) && records.read(id)) throw new Error('That voice service already exists.');
      await save(id, value);
    },
    async change(id, value) { await save(id, value, get(id)); },
    remove(id) {
      get(id); records.remove(id); secret.drop(id);
      for (const work of running.get(id) || []) work.abort({ code: 'gone' });
      if (chosen()?.service === id) prefs.remove('chosen');
    },
    choose(service, voice, speed = 1) {
      if (service !== 'builtin') selection({ service, id: voice });
      else if (!['buttery', 'system'].includes(voice)) throw new Error('Choose a voice.');
      if (!speedOK(speed)) throw new Error('Choose a speed from 0.7 to 1.5.');
      prefs.write('chosen', { service, voice, speed });
    },
    async voices(id, signal) {
      const r = get(id), key = secret.get(id, bound(r)), work = AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(wait)]);
      try {
        const rows = await abortable(kinds.get(r.kind).voices({ address: r.address, key, model: r.model, signal: work }), work);
        if (!Array.isArray(rows)) return [];
        return rows.slice(0, 500).flatMap(v => {
          const clean = s => name(s) && !/[<>]/.test(s) && (!key || !s.includes(key));
          return clean(v?.id) ? [{ id: v.id, name: clean(v.name) ? v.name : v.id, language: clean(v.language) ? v.language : '', ai: true }] : [];
        });
      } catch { return []; } // No list: enter the voice by name.
    },
    async suggest(value, fallback, signal) {
      let failed;
      try { failed = selection(value); } catch {}
      const available = api.list().services;
      const candidates = [lastGood, ...available.map(r => ({ service: r.id }))].filter(Boolean);
      const checked = await Promise.all(candidates.map(async candidate => {
        const row = available.find(r => r.id === candidate.service);
        if (!row || (row.id === failed?.service && !candidate.id)) return null;
        const found = (await api.voices(row.id, signal)).find(v => candidate.id ? v.id === candidate.id : true);
        if (!found || (row.id === failed?.service && found.id === failed.voice)) return null;
        return { name: row.name, paid: row.paid, voice: { service: row.id, id: found.id } };
      }));
      return checked.find(v => v && !v.paid) || fallback || checked.find(Boolean);
    },
    describe(value) { try { return selection(value).record.name; } catch { return 'The voice service'; } },
    look: () => discovery.look('voice', records.ids().map(id => records.read(id)?.address),
      (address, signal) => kinds.get('compatible').voices({ address, signal }).then(rows => rows.filter(v => name(v?.id) && !/[<>]/.test(v.id)).slice(0, 100).map(v => ({ id: v.id })))),
    speak: stream,
    test: (voice, signal) => stream(['This is a voice test.'], voice, signal),
  };
  return api;
}

// Page commands and audio pulls are independent: stop never waits for a server read.
async function loop(voices, wc, run, signal) {
  let work, failed;
  const slot = `speech-${wc.id ?? 0}`;
  const stop = () => {
    const old = work; work = null;
    old?.controller.abort();
    if (old?.feed) old.feed.return().catch(() => {});
  };
  const clear = () => { stop(); failed = null; notices.drop(slot); };
  signal.addEventListener('abort', clear, { once: true });
  const send = (id, value) => {
    if (!signal.aborted) return run(wc, `window.__VenclaveSpeech?.receive(${id},${JSON.stringify(value)});0`);
  };
  const problem = async (cmd, e) => {
    if (signal.aborted) return;
    const bad = notices.failure(e), title = e.serviceName || voices.describe(cmd.voice);
    failed = cmd.id;
    await send(cmd.id, { error: bad.reason, code: bad.code });
    const local = await run(wc, '!!window.speechSynthesis?.getVoices().some(v=>v.localService)').catch(() => false);
    const suggestion = await voices.suggest(cmd.voice, local ? { name: 'System', voice: 'system' } : null, signal);
    if (failed !== cmd.id || signal.aborted) return;
    notices.show({ slot, name: title, problem: bad, suggestion,
      open: () => run(wc, 'window.__ClaudePluginsV2?.openVoice?.();0').catch(() => {}),
      resume: voice => { if (failed === cmd.id && !signal.aborted) run(wc, `window.__VenclaveSpeech?.retry(${cmd.id},${JSON.stringify(voice)});0`).catch(() => {}); },
    });
  };
  try {
    while (!signal.aborted) {
      const cmd = await run(wc, 'window.__VenclaveSpeech?.next?.()');
      if (!cmd || signal.aborted) return;
      if (!Number.isSafeInteger(cmd.id)) continue;
      if (cmd.op === 'stop') { if ((work && work.id <= cmd.id) || (failed !== undefined && failed !== null && failed <= cmd.id)) clear(); continue; }
      if (cmd.op === 'start') {
        clear();
        const controller = new AbortController();
        try { work = { ...cmd, controller, feed: voices.speak(cmd.parts, cmd.voice, controller.signal) }; }
        catch (e) { problem(cmd, e).catch(() => {}); }
      }
      if (cmd.op === 'pull' && work?.id === cmd.id && !work.pulling) {
        const current = work;
        current.pulling = true;
        (async () => {
          let packet;
          try {
            const { value, done } = await current.feed.next();
            packet = done ? { done: true } : value.boundary ? value : { rate: value.rate, channels: value.channels, pcm: Array.from(value.pcm) };
          } catch (e) { if (current === work) { stop(); await problem(current, e); } return; }
          if (current !== work) return;
          current.pulling = false;
          if (packet.done || packet.error) stop();
          await send(current.id, packet);
        })().catch(() => {});
      }
    }
  } finally { clear(); signal.removeEventListener('abort', clear); }
}

module.exports = { create, loop };
