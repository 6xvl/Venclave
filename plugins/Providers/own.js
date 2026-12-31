// A provider the user added: `test` asks it for its models, which costs nothing, and `made` is what the router and the menu use.
const crypto = require('crypto');
const services = require('./services');
const { binding } = require('./keys');
const { isNear } = require('./address');
const { isClaude } = require('../_core/known');
const { isName } = require('./records');

const ROOM = 128000;   // for a service that doesn't say how much its models take. The router learns the real limit from a refusal.
const NO_CHAT = /embed|rerank|whisper|tts|transcri|moderation|dall-e|image|imagen|audio|realtime|guard|speech|sora|veo|ocr/i;
const PATHS = { chat: '/chat/completions', responses: '/responses', messages: '/messages' };
const last = real => real.split('/').pop().trim() || real;

// Each model has its provider in front of its id. So two services can have the same one, and none is ever mixed up with Claude's.
function idOf(provider, real) {
  const id = provider + ':' + real.replace(/[^A-Za-z0-9._:-]+/g, '-');
  return id.length <= 80 ? id : id.slice(0, 71) + '-' + crypto.createHash('sha1').update(real).digest('hex').slice(0, 8);
}

// Which header a server wants is only known afterwards. One that looks for the other ignores it.
const login = (shape, key) => !key ? {} : { authorization: 'Bearer ' + key, ...(shape !== 'chat' && shape !== 'responses' && { 'x-api-key': key }) };

function modelsOf(rows) {
  return rows.filter(m => m && isName(m.id) && !NO_CHAT.test(m.id) && !isClaude(last(m.id)) && !(m.capabilities && m.capabilities.completion_chat === false)).slice(0, 5000).map(m => {
    const named = [m.display_name, m.name].find(isName);
    const room = [m.context_window, m.context_length, m.max_context_length, m.max_input_tokens, m.max_model_len, m.meta && m.meta.n_ctx].find(n => Number.isSafeInteger(n) && n > 0);
    return { id: m.id, name: named ? named.trim() : last(m.id), ...(room && { room }) };
  });
}

// state: ready, refused, down, nolist (it is there, but gives no list), key (it needs one)
async function test({ service, url, shape }, key) {
  const known = services[service], ask = async (address, more) => {
    let reply;
    try { reply = await fetch(address, { redirect: 'error', signal: AbortSignal.timeout(10000), headers: { ...login(shape || (known && known.shape), key), ...more } }); } catch (e) { return { state: 'down' }; }
    const said = await reply.text().catch(() => '');
    if (reply.status === 401 || reply.status === 403 || (reply.status === 400 && /api.?key/i.test(said))) return { state: key ? 'refused' : 'key' };
    let data;
    try { data = JSON.parse(said); } catch (e) {}
    const rows = reply.ok && data && (Array.isArray(data) ? data : data.data);
    return { state: reply.ok ? 'ready' : reply.status >= 500 ? 'down' : 'nolist', rows: Array.isArray(rows) ? rows : null };
  };
  if (known) {
    if (!key) return { state: 'key' };
    const proved = known.proof ? await ask(known.proof) : { state: 'ready' };
    const found = proved.state === 'ready' ? await ask(known.models || known.api + '/models') : proved;
    return found.rows ? { state: 'ready', api: known.api, shape: known.shape, models: modelsOf(found.rows) } : { state: found.state === 'ready' ? 'nolist' : found.state };
  }
  let best = null;
  for (const api of /\/v\d+$/.test(url) ? [url] : [url, url + '/v1']) {
    const found = await ask(api + '/models', { 'anthropic-version': '2023-06-01' });
    // Claude's format has a type with each model, OpenAI's an object.
    if (found.rows) return { state: 'ready', api, shape: found.rows.some(m => m && m.type === 'model' && !m.object) ? 'messages' : 'chat', models: modelsOf(found.rows) };
    if (found.state === 'ready') found.state = 'nolist';
    if (!best || best.state === 'nolist') best = found;
    if (found.state === 'down') break;
  }
  return best;
}

function made(id, record, keyOf) {
  if (record.folder) {
    const source = Object.create(require('./providers/codex'));
    source.folder = record.folder;
    source.name = record.name;
    const rooms = source.rooms;
    const models = Object.entries(source.models).map(([real, name]) => ({ id: real, name, room: rooms[real] }));
    const p = made(id, { name: record.name, models, hidden: record.hidden, main: record.main || source.main, url: source.url }, keyOf);
    return { ...p, provider: 'codex', folder: record.folder, key: null, paid: false, tools: source.tools,
      shape: source.shape, keeps: source.keeps, url: source.url, headers: () => source.headers() };
  }
  const service = services[record.service], seen = record.seen || {}, near = !service && isNear(record.url);
  const shape = service ? service.shape : record.shape || seen.shape || 'chat';
  const api = service ? service.api : [record.url, record.url + '/v1'].includes(seen.api) ? seen.api : record.url;
  const all = [...new Map([...(seen.models || []), ...(record.models || [])].map(m => [m.id, m])).values()], ids = all.map(m => [idOf(id, m.id), m]);
  const hidden = new Set(record.hidden), shown = ids.filter(([, m]) => !hidden.has(m.id)).map(([model]) => model);
  const main = record.main && idOf(id, record.main);
  return {
    provider: record.provider, name: record.name || (service ? service.name : id), own: true, discovered: record.discovered === true, near, key: id, binding: bound(record), paid: !near, share: record.share || 0,
    url: api + PATHS[shape], shape, usage: service && service.usage,
    models: Object.fromEntries(ids.map(([model, m]) => [model, m.name || last(m.id)])),
    real: Object.fromEntries(ids.map(([model, m]) => [model, m.id])),
    rooms: Object.fromEntries(ids.map(([model, m]) => [model, m.room || (near ? 0 : ROOM)])),
    hidden: new Set(ids.filter(([, m]) => hidden.has(m.id)).map(([model]) => model)),
    main: shown.includes(main) ? main : shown[0],
    headers: () => login(shape, keyOf(id)),
  };
}

// Discovery uses only the fixed loopback endpoints, refuses redirects, and never sends a key.
async function probe(api, signal) {
  const get = async endpoint => {
    const response = await fetch(api + endpoint, { signal, redirect: 'error' });
    if (!response.ok || !response.body) { await response.body?.cancel(); return null; }
    let size = 0; const chunks = [];
    for await (const chunk of response.body) {
      if ((size += chunk.length) > 262144) return null;
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
  const [listing, audio] = await Promise.all([get('/models'), get('/audio/voices')].map(p => p.catch(() => null)));
  const voices = Array.isArray(audio) ? audio : audio?.voices || audio?.data;
  if (Array.isArray(voices) && voices.some(v => isName(typeof v === 'string' ? v : v?.id))) return [];
  const rows = Array.isArray(listing) ? listing : listing?.data;
  return Array.isArray(rows) ? modelsOf(rows.filter(m => m && m.type !== 'voice' && m.capabilities?.speech !== true && m.task !== 'text-to-speech')).slice(0, 100) : [];
}

const bound = record => record.service ? binding(record.service, services[record.service]?.api) : record.url ? binding('own', record.url) : null;
module.exports = { test, made, idOf, probe, bound };
