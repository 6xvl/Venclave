const { address: check } = require('../address');
const RATE = 24000, MAX = RATE * 2 * 600, HEADER = 65536;
const reasons = Object.freeze({
  refused: 'The speech server refused the key.',
  response: 'The speech server refused the request.',
  format: 'The speech server sent an unsupported audio format.',
  cut: 'The speech server closed before the audio was complete.',
  size: 'The speech server sent too much audio.',
});
const fail = code => { throw new Error(reasons[code]); };
const root = address => check(address).replace(/(?:\/v1)?\/audio\/(?:speech|voices)$|\/v1$/, '') + '/v1/audio/';
const auth = key => key ? { authorization: 'Bearer ' + key } : {};
const discard = reply => reply.body?.cancel().catch(() => {});
const pcmType = /^(?:audio\/(?:pcm|raw)|application\/octet-stream)$/;
const wavType = /^(?:audio\/(?:wav|wave|x-wav|vnd\.wave))$/;
const badPCM = [400, 406, 415, 422, 501];

async function responseCode(reply) {
  if (reply.status >= 400 && reply.status < 500 && reply.body && /application\/json/i.test(reply.headers.get('content-type') || '')) {
    try {
      let size = 0; const chunks = [];
      for await (const chunk of reply.body) {
        if ((size += chunk.length) > 16384) return null;
        chunks.push(chunk);
      }
      const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.error;
      for (const field of [value?.code, value?.type]) {
        if (['insufficient_quota', 'billing_hard_limit_reached'].includes(field)) return 'credits';
        if (field === 'rate_limit_exceeded') return 'limit';
        if (field === 'invalid_api_key') return 'key';
        if (['model_not_found', 'voice_not_found'].includes(field)) return 'gone';
      }
    } catch {}
  } else await discard(reply);
  return null;
}

async function* frames(body, wav, length) {
  let pending = Buffer.alloc(0), left = wav ? null : length, total = 0, riff, format = false;
  for await (const bytes of body) {
    let data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (wav && left === null) {
      // Parse only a bounded header. Audio already in this read is not subject to the header limit.
      const take = Math.min(data.length, HEADER - pending.length);
      pending = Buffer.concat([pending, data.subarray(0, take)]);
      data = data.subarray(take);
      let at = 12;
      if (pending.length >= 12) {
        if (pending.toString('ascii', 0, 4) !== 'RIFF' || pending.toString('ascii', 8, 12) !== 'WAVE') fail('format');
        riff = pending.readUInt32LE(4) + 8;
        format = false;
        while (at + 8 <= pending.length) {
          const kind = pending.toString('ascii', at, at + 4), size = pending.readUInt32LE(at + 4);
          at += 8;
          if (at + size > riff) fail('format');
          if (kind === 'data') {
            if (!format || !size || size % 2 || at + size !== riff || (length !== null && length !== riff)) fail('format');
            if (size > MAX) fail('size');
            left = size;
            data = Buffer.concat([pending.subarray(at), data]); pending = Buffer.alloc(0);
            break;
          }
          if (at + size + (size % 2) > HEADER) fail('format');
          if (at + size + (size % 2) > pending.length) break;
          if (kind === 'fmt ') {
            if (format || size < 16 || pending.readUInt16LE(at) !== 1 || pending.readUInt16LE(at + 2) !== 1 ||
                pending.readUInt32LE(at + 4) !== RATE || pending.readUInt32LE(at + 8) !== RATE * 2 ||
                pending.readUInt16LE(at + 12) !== 2 || pending.readUInt16LE(at + 14) !== 16) fail('format');
            format = true;
          }
          at += size + (size % 2);
        }
      }
      if (left === null) { if (pending.length >= HEADER) fail('format'); continue; }
    }
    total += data.length;
    if (total > MAX) fail('size');
    if (left !== null && (left -= data.length) < 0) fail('format');
    if (pending.length) data = Buffer.concat([pending, data]);
    const end = data.length & ~1;
    pending = Buffer.from(data.subarray(end));
    // Small transport frames let playback pull at its own pace.
    for (let at = 0; at < end; at += 4800) {
      const pcm = new Int16Array(Math.min(4800, end - at) / 2);
      for (let i = 0; i < pcm.length; i++) pcm[i] = data.readInt16LE(at + i * 2);
      yield { rate: RATE, channels: 1, pcm };
    }
  }
  if (!total || pending.length || (left !== null && left !== 0)) fail('cut');
}

module.exports = {
  id: 'compatible', name: 'OpenAI-compatible', needs: ['address', 'model'], limit: 4000,
  async voices({ address, key, signal }) {
    const reply = await fetch(root(address) + 'voices', { headers: auth(key), redirect: 'error', signal });
    if (!reply.ok || !reply.body) { await discard(reply); return []; }
    let size = 0;
    const chunks = [];
    for await (const chunk of reply.body) {
      if ((size += chunk.length) > 65536) return [];
      chunks.push(chunk);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const rows = Array.isArray(data) ? data : data?.voices || data?.data;
    return Array.isArray(rows) ? rows.map(v => typeof v === 'string' ? { id: v, name: v } : v) : [];
  },
  async *speak({ text, voice, speed, address, key, model, signal }) {
    for (const response_format of ['pcm', 'wav']) {
      const reply = await fetch(root(address) + 'speech', {
        method: 'POST', redirect: 'error', signal,
        headers: { ...auth(key), 'content-type': 'application/json' },
        body: JSON.stringify({ model, input: text, voice, speed, response_format }),
      });
      if (!reply.ok) {
        const explicit = await responseCode(reply);
        if (!explicit && response_format === 'pcm' && badPCM.includes(reply.status)) continue;
        const code = explicit || ({ 401: 'key', 403: 'key', 402: 'credits', 429: 'limit', 404: 'gone', 410: 'gone', 503: 'off' })[reply.status] || 'other';
        const retry = reply.headers.get('retry-after');
        const retryAt = retry && (/^\d+$/.test(retry) ? Date.now() + 1000 * Number(retry) : Date.parse(retry));
        throw Object.assign(new Error(reasons[code === 'key' ? 'refused' : 'response']), { code, retryAt });
      }
      const [type, ...params] = (reply.headers.get('content-type') || '').toLowerCase().split(';').map(s => s.trim());
      const wav = wavType.test(type);
      if (!reply.body || (!wav && (response_format !== 'pcm' || !pcmType.test(type))) ||
          params.some(p => /^(rate|channels|bits|bitdepth)\s*=/.test(p) && !/^(rate=24000|channels=1|bits=16|bitdepth=16)$/.test(p))) {
        await discard(reply); fail('format');
      }
      const header = reply.headers.get('content-length'), length = header === null ? null : Number(header);
      if (length !== null && (!Number.isSafeInteger(length) || length < 1 || length > MAX + (wav ? HEADER : 0) || (!wav && (length > MAX || length % 2)))) {
        await discard(reply); fail('size');
      }
      try { yield* frames(reply.body, wav, length); }
      catch (error) { if (error.message === reasons.cut || !Object.values(reasons).includes(error.message)) throw Object.assign(new Error(reasons.cut), { code: 'cut' }); throw error; }
      return;
    }
  },
};
Object.defineProperty(module.exports, 'reasons', { value: reasons });
