// Where the engine of a chat with another provider sends its requests: 127.0.0.1, only with the key it was started with.
// Such an engine never gets Claude's login, so there is none that could reach the provider.
const http = require('http'), crypto = require('crypto');
const { Readable, Transform } = require('stream');

const SHAPES = { messages: require('./shapes/messages'), responses: require('./shapes/responses'), chat: require('./shapes/chat') };
const { view, tokens } = require('./view');
const catalog = require('./catalog');
const toolCatalog = require('./tool-catalog');
const { remember } = require('../_core/looked-up');
const MOST = 128 * 1024 * 1024;
const TYPES = { 400: 'invalid_request_error', 401: 'authentication_error', 403: 'permission_error', 404: 'not_found_error', 413: 'request_too_large', 429: 'rate_limit_error', 529: 'overloaded_error' };

const last = new WeakMap();   // the model a provider was asked for last: a local server shouldn't load another one for a small job

class Refused extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }

// Claude Code keeps most tools out of the prompt until the model asks for one. Only Claude knows how that is written,
// so others get the tools that were asked for so far, and the rest of it as text.
function plain(body) {
  const loaded = new Set();
  const swap = block => {
    if (!block || typeof block !== 'object') return block;
    const name = block.type === 'tool_reference' ? block.tool_name : block.type === 'tool_addition' && block.tool ? block.tool.tool_name || block.tool.name : null;
    if (name) { loaded.add(name); return { type: 'text', text: `The tool ${name} can be used now.` }; }
    return Array.isArray(block.content) ? { ...block, content: block.content.map(swap) } : block;
  };
  const messages = body.messages.map(swap);
  const tools = (body.tools || []).filter(t => t.input_schema && (!t.defer_loading || loaded.has(t.name)))
    .map(({ name, description, input_schema }) => ({ name, description, input_schema }));
  const { metadata, context_management, thread, diagnostics, tools: _, ...rest } = body;   // metadata names the Claude account
  if (Array.isArray(rest.system)) rest.system = rest.system.filter(b => !/^x-anthropic-/.test(b.text));   // a note for Claude's bills
  return { ...rest, messages, ...(tools.length && { tools }) };
}

async function* eventsOf(stream) {
  let text = '';
  const read = new TextDecoder();
  for await (const bytes of stream) {
    text += read.decode(bytes, { stream: true });
    const lines = text.split('\n');
    text = lines.pop();
    for (const line of lines) if (line.startsWith('data:') && line.slice(5).trim() !== '[DONE]') yield JSON.parse(line.slice(5));
  }
}

// For the few requests of Claude Code that want the answer in one piece.
async function whole(events) {
  let message;
  for await (const e of events) {
    if (e.type === 'error') throw new Refused(502, e.error.message);
    if (e.type === 'message_start') message = e.message;
    if (e.type === 'content_block_start') message.content.push({ ...e.content_block });
    if (e.type === 'message_delta') { Object.assign(message, e.delta); message.usage = e.usage; }
    if (e.type !== 'content_block_delta') continue;
    const block = message.content[e.index], { type, ...delta } = e.delta;
    if (type === 'input_json_delta') block.input = JSON.parse(delta.partial_json);
    else for (const [key, value] of Object.entries(delta)) block[key] += value;
  }
  return message;
}

async function body(req) {
  const size = Number(req.headers['content-length']);
  if (size > MOST) throw new Refused(400, 'This chat is over 128 MB, more than can be sent.');
  const bytes = size ? Buffer.allocUnsafeSlow(size) : null, parts = [];
  let used = 0;
  for await (const chunk of req) {
    if (used + chunk.length > MOST) throw new Refused(400, 'This chat is over 128 MB, more than can be sent.');
    if (bytes) chunk.copy(bytes, used); else parts.push(chunk);
    used += chunk.length;
  }
  if (bytes && used !== size) throw new Refused(400, 'Incomplete request.');
  if (bytes) return bytes.buffer;
  const joined = new Uint8Array(used);
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
    if (offset % (4 * 1024 * 1024) < part.length) await new Promise(resolve => setImmediate(resolve));
  }
  return joined.buffer;
}

function parse(raw) {
  try { return JSON.parse(Buffer.from(raw)); }
  catch { throw new Refused(400, 'The request is not JSON.'); }
}

function prepare(asked, { model, format, room, requested, capacity, count, chat, thread, keeps, provider, usage, lean, active }) {
  const original = plain(asked);
  lean ??= !!chat && !asked.messages.some(m => m.role === 'assistant') && original.tools?.some(t => catalog.recallName.test(t.name)) === true;
  const lists = lean ? catalog.compact(original) : { ask: original, entries: [] };
  const selected = lean ? toolCatalog.prepareTools(lists.ask, active) : { ask: lists.ask };
  const { ask } = selected;
  ask.model = model;
  const cuts = [];
  const copy = limited(ask, room, (before, after) => cuts.push([before, after]));
  let size = tokens(copy);
  if (requested && size + requested > capacity) {
    copy.max_tokens = reserve(capacity, requested);
    size += tokens(copy.max_tokens) - tokens(requested);
  }
  const body = count ? null : JSON.stringify(SHAPES[format].ask(copy, { chat: keeps ? thread : chat, keeps, provider, usage }));
  return { size, cuts, body, lean, active: selected.active, hidden: selected.hidden, recall: selected.recall,
    entries: count ? [] : [...lists.entries, ...(selected.entries || [])], tools: ask.tools?.map(({ name }) => ({ name })) };
}

const reserve = (capacity, requested) => Math.min(requested, Math.max(1024, Math.floor(capacity / 4)), Math.floor(capacity / 2));
const { parentPort, workerData } = require('node:worker_threads');
if (parentPort && workerData?.providerView && require.main === module) {
  let raw, asked;
  parentPort.on('message', job => {
    try {
      if (job.raw) {
        raw = job.raw;
        asked = parse(raw);
        const { model, max_tokens, stream, thread } = asked;
        if (typeof model !== 'string' || model.length > 4096 || (max_tokens != null && typeof max_tokens !== 'number'))
          throw new Refused(400, 'Invalid model or answer size.');
        return parentPort.postMessage({ info: { model, max_tokens, stream: !!stream, continuing: thread?.type === 'continue' } });
      }
      const done = prepare(asked, job);
      const bytes = done.body === null ? null : new TextEncoder().encode(done.body);
      parentPort.postMessage({ ...done, body: bytes, raw }, bytes ? [raw, bytes.buffer] : [raw]);
      raw = asked = null;
    } catch (e) {
      parentPort.postMessage({ error: e instanceof Refused ? e.message : 'Could not prepare this chat. Nothing was sent.' });
    }
  });
}

// One exchange at a time: only the active job can own the transferred buffer.
function views(room = 256 << 20) {
  const queue = [];
  let worker, idle, active, stopped = false;
  function end() {
    clearTimeout(idle);
    const old = worker;
    worker = null;
    old?.terminate().catch(() => {});
  }
  function finish(job, error, result) {
    clearTimeout(job.deadline);
    clearTimeout(job.timer);
    job.signal.removeEventListener('abort', job.cancel);
    if (job === active) {
      active = null;
      if (error) end();
      else idle = setTimeout(end, 180000).unref();
    } else {
      const index = queue.indexOf(job);
      if (index < 0) return;
      queue.splice(index, 1);
    }
    if (error) job.reject(error); else job.resolve(result);
    next();
  }
  function next() {
    if (active || stopped || !queue.length) return;
    clearTimeout(idle);
    const job = active = queue.shift();
    job.timer = setTimeout(() => job.fail(new Refused(400, 'Preparing this chat took over 5 seconds. Nothing was sent.')), 5000);
    try {
      if (!worker) {
        const { Worker } = require('node:worker_threads');
        const current = worker = new Worker(__filename, { workerData: { providerView: true } });
        const failed = () => { if (worker === current) active ? active.fail() : end(); };
        current.on('error', failed).on('exit', failed);
        current.on('message', data => { if (worker === current) active?.receive(data); });
      }
      worker.postMessage({ raw: job.raw }, [job.raw]);
    } catch { job.fail(); }
  }
  return {
    submit(raw, options, signal) {
      return new Promise((resolve, reject) => {
        if (stopped || signal.aborted) return reject(new Refused(400, 'Request cancelled.'));
        const waiting = queue.reduce((sum, job) => sum + job.raw.byteLength, raw.byteLength);
        if (queue.length >= 32 || queue.length && waiting > room) return reject(new Refused(429, 'Chat preparation queue is full. Try again. Nothing was sent.'));
        const job = { raw, signal, resolve, reject,
          cancel: () => job.fail(new Refused(400, 'Request cancelled.')),
          fail(error = new Refused(400, 'Could not prepare this chat. Nothing was sent.')) { finish(job, error); },
          receive(data) {
            if (data.error) return job.fail(new Refused(400, data.error));
            if (data.info) {
              try { worker.postMessage(options(data.info)); } catch (e) { job.fail(e); }
            } else finish(job, null, data);
          },
        };
        job.deadline = setTimeout(() => job.fail(new Refused(400, 'Chat preparation exceeded 15 seconds including queue time. Nothing was sent.')), 15000);
        signal.addEventListener('abort', job.cancel, { once: true });
        queue.push(job);
        next();
      });
    },
    close() {
      stopped = true;
      for (const job of [...queue]) job.cancel();
      if (active) active.cancel(); else end();
    },
  };
}

const fallback = 32000;
function tooLong(error) {
  return [error?.code, error?.type, error?.details?.error_code].some(code =>
    ['context_length_exceeded', 'exceed_context_size_error', 'request_too_large', 'prompt_too_long', 'context_window_exceeded'].includes(code));
}

function limited(ask, room, log) {
  try {
    return view(ask, room, {
      recall: ask.tools?.some(t => /^(?:mcp__(?:plugin_)?recall__)?recall$/.test(t.name)) || false,
      onCut: log,
    });
  } catch (e) {
    if (e.needed) throw new Refused(400, `This chat is too long for this model by about ${e.needed - room} tokens. Pick a model with more room.`);
    throw new Refused(400, 'Could not prepare this chat for this model. Nothing was sent.');
  }
}

// A Responses refusal can arrive after HTTP 200 but before any output.
async function responses(reply) {
  const events = eventsOf(reply.body);
  while (true) {
    const { value: event, done } = await events.next();
    if (done) return events;
    if (['response.created', 'response.in_progress', 'response.queued'].includes(event.type)) continue;
    if (tooLong(event.response?.error || event.error || event)) { await events.return(); return null; }
    return (async function* () { yield event; yield* events; })();
  }
}

async function handle(req, res, providers, secret, keyOf, limits, log, pool, gone, modes) {
  const given = Buffer.from(String(req.headers.authorization || '')), wanted = Buffer.from('Bearer ' + secret);
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) throw new Refused(403, 'Only for chats of this PC.');
  const [, id, route] = /^\/([\w-]+)(\/[^?]*)/.exec(req.url) || [];
  const agent = route?.startsWith('/agent/');
  const path = agent ? route.slice(6) : route;
  const provider = Object.hasOwn(providers, id || '') && providers[id];
  if (!path || req.method !== 'POST' || !path.startsWith('/v1/messages') || (!provider && !gone(id))) throw new Refused(404, 'Not here.');
  if (!provider) throw new Refused(400, gone(id) + ' Nothing was sent.');
  const login = provider.key ? keyOf(provider) : '';
  if (provider.key && !login && !provider.near) throw new Refused(400, `${provider.name} has no key. Open Venclave, go to Providers and give it one, or pick another model for this chat. Nothing was sent.`);
  // With the address of now, for the whole request: both can change meanwhile, and a new key must not get to the old address.
  let headers = provider.own ? provider.headers() : null;
  // Some services repeat the key in what they say about it.
  const clean = text => login ? text.split(login).join('(your key)') : text;
  const left = new AbortController();
  res.on('close', () => left.abort());
  let raw = await body(req);
  const large = raw.byteLength > 65536;
  const asked = large ? null : parse(raw);
  const format = provider.shape || 'messages', shape = SHAPES[format];
  const count = path === '/v1/messages/count_tokens', session = req.headers['x-claude-code-session-id'];
  const chat = provider.provider && session ? `${id}:${session}` : session;
  // Helpers work side by side in one chat, each with a talk of its own. The whole name may have 64 letters.
  const helper = req.headers['x-claude-code-agent-id'], thread = chat && helper && /^[\w-]{1,19}$/.test(helper) ? `${chat}:${helper}` : chat;
  let mode = agent ? { lean: false } : modes.get(chat), substitutes, recall;
  let reply, stream, guess = Infinity, model, key, listed, capacity, requested, room, ask, streaming;
  function options(info) {
    if (!ask) {
      if ((large && info.continuing) || info.thread?.type === 'continue') throw new Refused(404, `${provider.name} keeps no chats.`, 'thread_not_found');
      model = info.model;
      if (!Object.hasOwn(provider.models, model) && !Object.hasOwn(provider.real || {}, model)) {
        if (!/haiku/i.test(model)) throw new Refused(400, `${model} is not a model of ${provider.name} now. Pick another one in the model menu to go on. Nothing was sent.`);
        model = provider.small || last.get(provider);
        if (!model) throw new Refused(400, `${provider.name} has no model for this.`);
      }
      if (!count) last.set(provider, model);
      key = `${id}/${model}`;
      listed = provider.rooms?.[model];
      if (limits.get(key)?.listed !== listed) limits.delete(key);
      capacity = limits.get(key)?.room ?? (Number.isSafeInteger(listed) && listed > 0 ? listed : fallback);
      requested = shape === SHAPES.messages ? info.max_tokens ?? 0 : 0;
      if (!Number.isSafeInteger(requested) || requested < 0) throw new Refused(400, 'Invalid answer size.');
      ask = { model: provider.real?.[model] || model, provider: id };
      streaming = info.stream;
    }
    if (capacity < 2) throw new Refused(400, 'This model has no room for this chat. Pick a model with more room.');
    room = Math.min(capacity - reserve(capacity, requested), guess);
    return { model: ask.model, format, room, requested, capacity, count, chat, thread, keeps: !!provider.keeps, provider: id, usage: provider.usage, lean: mode?.lean, active: mode?.active };
  }
  for (let attempt = 0; ; attempt++) {
    const done = large ? await pool.submit(raw, options, left.signal) : prepare(asked, options(asked));
    if (left.signal.aborted) return;
    if (large) raw = done.raw;
    ask.tools = done.tools;
    for (const [before, after] of done.cuts) log(`${model} ${before} ${after}`);
    if (count) return send(res, 200, { input_tokens: done.size });
    if (chat && !agent) modes.set(chat, mode = { lean: done.lean, active: done.active });
    substitutes = toolCatalog.substitutions(done.hidden || [], done.tools?.map(t => t.name));
    recall = done.recall;
    remember(session, done.entries);
    headers ||= { ...(provider.key && { 'x-api-key': login }), ...(provider.headers && provider.headers()) };
    reply = await fetch(provider.url, {
      method: 'POST', signal: left.signal, ...((provider.own || provider.key) && { redirect: 'error' }),
      headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...headers, ...(provider.keeps && thread && { [provider.keeps]: thread }) },
      body: done.body,
    }).catch(e => { throw left.signal.aborted ? e : new Refused(502, `${provider.name} doesn't answer. Is it running?`); });
    let error;
    if (reply.status === 401) provider.recheck = true;   // index.js asks whether the key is still good
    if (reply.ok) {
      if (shape.answer) {
        stream = await responses(reply);
        if (stream) break;
      } else {
        if (!/event-stream/.test(reply.headers.get('content-type'))) break;
        // Inspect only the opening event, keeping the original bytes for signed().
        const events = eventsOf(reply.clone().body);
        const first = await events.next();
        void events.return().catch(() => {});
        error = first.value?.error;
        if (!tooLong(error)) break;
        await reply.body.cancel();
      }
    } else {
      const said = await reply.json().catch(() => null);
      error = said?.error || said;
      if (reply.status !== 413 && !tooLong(error)) {
        const again = reply.headers.get('retry-after');
        if (again) res.setHeader('retry-after', again);
        const why = error?.message || said?.detail || said?.message;
        // Never relay Code's compaction trigger, even for an unclassified error.
        if (typeof why === 'string' && /prompt is too long/i.test(why)) throw new Refused(400, 'The model refused this chat. Pick a model with more room.');
        throw new Refused(reply.status, `${provider.name}: ${typeof why === 'string' ? clean(why) : 'error ' + reply.status}`);
      }
    }
    const reported = error?.n_ctx;
    if (Number.isSafeInteger(reported) && reported > 0 && reported < capacity) {
      capacity = reported;
      limits.set(key, { listed, room: reported });
    } else {
      // No measured limit: shrink this attempt only, never future calls.
      guess = Math.floor(Math.min(room, done.size) * .8);
    }
    if (attempt) throw new Refused(400, 'This chat is too long for this model even after a second try. Pick a model with more room.');
  }
  if (!shape.answer) {
    const type = reply.headers.get('content-type') || 'application/json';
    if (substitutes.size) {
      if (!/event-stream/.test(type)) {
        const answer = await reply.json();
        if (Array.isArray(answer.content)) answer.content = answer.content.map(b => toolCatalog.rewriteBlock(b, substitutes, recall));
        return send(res, 200, answer);
      }
      const events = toolCatalog.rewriteEvents(eventsOf(reply.body), substitutes, recall);
      return relay(res, events, id);
    }
    res.writeHead(200, { 'content-type': type });
    const body = Readable.fromWeb(reply.body).on('error', () => res.destroy());
    return (/event-stream/.test(type) ? body.pipe(signed(id)) : body).pipe(res);
  }
  const original = cleaned(shape.answer(stream, ask), clean);
  const events = substitutes.size ? toolCatalog.rewriteEvents(original, substitutes, recall) : original;
  if (!streaming) return send(res, 200, await whole(events));
  return relay(res, events, id);
}

async function relay(res, events, id) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for await (const e of events) {
    if (e.type === 'message_start') e.message.id = idOf(id);
    res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  }
  res.end();
}

async function* cleaned(events, clean) {
  for await (const e of events) yield e.type === 'error' ? { ...e, error: { ...e.error, message: clean(String(e.error.message)) } } : e;
}

// A message's id says who wrote it. It is all the page has of an answer.
const idOf = provider => `msg_ven_${provider}_${crypto.randomUUID()}`;

// Puts it into a stream that is passed on as it is. The id comes in the first event, and until then nothing else is held back.
function signed(provider) {
  let held = Buffer.alloc(0), done = false;
  return new Transform({
    transform(piece, _, next) {
      if (done) return next(null, piece);
      held = Buffer.concat([held, piece]);
      const text = held.toString('latin1'), at = /"message"\s*:\s*\{[^{}]*?"id"\s*:\s*"([^"]*)"/.exec(text);
      if (!at && !text.includes('content_block') && held.length < 65536) return next();
      done = true;
      const end = at ? at.index + at[0].length - 1 : 0;
      next(null, at ? Buffer.from(text.slice(0, end - at[1].length) + idOf(provider) + text.slice(end), 'latin1') : held);
    },
    flush(next) { next(null, done ? undefined : held); },
  });
}

const send = (res, status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };

// `kept` has the port and the key of the last start, so chats that are open go on after the plugin was loaded anew.
// `providers` can change while it runs: an answer goes on with what it began with. `gone(id)` says what to do in a chat whose
// provider isn't there any more, or nothing for one that never was.
function open(providers, keyOf, kept, log, gone = () => '') {
  kept.limits ||= new Map();
  kept.catalogModes ||= new Map();
  kept.secret ||= crypto.randomBytes(24).toString('hex');
  const pool = views();
  const sessions = new Map();
  const server = http.createServer((req, res) => {
    const session = req.headers['x-claude-code-session-id'];
    const chat = session && req.url.split('/')[1] + ':' + session;
    const start = () => !res.destroyed && handle(req, res, providers, kept.secret, keyOf, kept.limits, log, pool, gone, kept.catalogModes);
    const task = (sessions.get(chat) || Promise.resolve()).then(start).catch(e => {
      if (res.destroyed) return;
      if (!(e instanceof Refused)) log('request failed: ' + e.message);
      if (res.headersSent) return res.destroy();
      const status = e.status || 502;
      send(res, status, { type: 'error', error: { type: TYPES[status] || 'api_error', message: e.message, ...(e.code && { details: { error_code: e.code } }) } });
    });
    if (chat) {
      sessions.set(chat, task);
      task.finally(() => { if (sessions.get(chat) === task) sessions.delete(chat); });
    }
  });
  return new Promise((resolve, reject) => {
    // Another program can have taken the port in the meantime.
    server.on('error', e => { if (e.code === 'EADDRINUSE' && kept.port) { kept.port = 0; server.listen(0, '127.0.0.1'); } else reject(e); });
    server.listen(kept.port || 0, '127.0.0.1');
    server.once('listening', () => {
      kept.port = server.address().port;
      kept.open = true;   // ProviderGuard passes on to it what came there meanwhile
      // "opus" and the other short names mean the chat's own model there, so agents that ask for one still work.
      const names = (id, model) => Object.fromEntries([['OPUS', model], ['SONNET', model], ['FABLE', model], ['HAIKU', providers[id]?.small || model]].map(([k, v]) => [`ANTHROPIC_DEFAULT_${k}_MODEL`, v]));
      // The engine owns the complete history. Only the outgoing copy has a smaller budget.
      const env = (id, model, agent = false) => ({
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${kept.port}/${id}${agent ? '/agent' : ''}`, ANTHROPIC_AUTH_TOKEN: kept.secret,
        ...names(id, model), CLAUDE_CODE_MAX_CONTEXT_TOKENS: '1000000',
      });
      resolve({ env, close: () => { kept.open = false; pool.close(); server.close(); server.closeAllConnections(); } });
    });
  });
}

module.exports = { open, signed, plain, views };
