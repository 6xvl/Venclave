// Where the engine of a chat with another provider sends its requests: 127.0.0.1, only with the key it was started with.
// Such an engine never gets Claude's login, so there is none that could reach the provider.
const http = require('http'), crypto = require('crypto');
const { Readable, Transform } = require('stream');

const SHAPES = { messages: require('./shapes/messages'), responses: require('./shapes/responses') };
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
    for (const line of lines) if (line.startsWith('data:') && line.trim() !== 'data: [DONE]') yield JSON.parse(line.slice(5));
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
  const parts = [];
  let size = 0;
  for await (const p of req) { if ((size += p.length) > MOST) throw new Refused(413, 'The request is too big.'); parts.push(p); }
  try { return JSON.parse(Buffer.concat(parts)); } catch (e) { throw new Refused(400, 'The request is not JSON.'); }
}

async function handle(req, res, providers, secret, keyOf) {
  const given = Buffer.from(String(req.headers.authorization || '')), wanted = Buffer.from('Bearer ' + secret);
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) throw new Refused(403, 'Only for chats of this PC.');
  const [, id, path] = /^\/([\w-]+)(\/[^?]*)/.exec(req.url) || [];
  const provider = Object.hasOwn(providers, id || '') && providers[id];
  if (!provider || req.method !== 'POST' || !path.startsWith('/v1/messages')) throw new Refused(404, 'Not here.');
  const asked = await body(req);
  // To Anthropic, Claude Code sends only what is new, and the server has the rest. Others keep nothing, and for this answer Claude
  // Code sends the whole chat (platform.claude.com, "Message threads").
  if (asked.thread && asked.thread.type === 'continue') throw new Refused(404, `${provider.name} keeps no chats.`, 'thread_not_found');
  // Nobody bills by it, Claude Code only wants to know about how full the chat is.
  if (path === '/v1/messages/count_tokens') return send(res, 200, { input_tokens: Math.ceil(JSON.stringify(plain(asked)).length / 4) });

  const ask = plain(asked), shape = SHAPES[provider.shape || 'messages'];
  // `real` also has those a server on this PC had before: it can be too busy to say what it has, and still answer.
  if (!Object.hasOwn(provider.models, ask.model) && !Object.hasOwn(provider.real || {}, ask.model)) {
    // Claude Code asks a Haiku for small jobs, like a title. Anything else was meant for Claude and must not end up elsewhere.
    if (!/haiku/i.test(ask.model)) throw new Refused(400, `${ask.model} is not a model of ${provider.name}. Pick it in the model menu to switch this chat.`);
    ask.model = provider.small || last.get(provider);
    if (!ask.model) throw new Refused(400, `${provider.name} has no model for this.`);
  }
  last.set(provider, ask.model);
  ask.model = (provider.real || {})[ask.model] || ask.model;
  const left = new AbortController();
  res.on('close', () => left.abort());
  const reply = await fetch(provider.url, {
    method: 'POST', signal: left.signal,
    headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...(provider.key && { 'x-api-key': keyOf(provider) }), ...(provider.headers && provider.headers()) },
    body: JSON.stringify(shape.ask(ask, { chat: req.headers['x-claude-code-session-id'] })),
  }).catch(e => { throw left.signal.aborted ? e : new Refused(502, `${provider.name} doesn't answer. Is it running?`); });
  if (!reply.ok) {
    const text = await reply.text();
    let why;
    try { const said = JSON.parse(text); why = (said.error && said.error.message) || said.detail || said.message; } catch (e) {}
    const again = reply.headers.get('retry-after');
    if (again) res.setHeader('retry-after', again);
    throw new Refused(reply.status, `${provider.name}: ${typeof why === 'string' ? why : 'error ' + reply.status}`);
  }
  if (!shape.answer) {
    const type = reply.headers.get('content-type') || 'application/json';
    res.writeHead(200, { 'content-type': type });
    const body = Readable.fromWeb(reply.body).on('error', () => res.destroy());
    return (/event-stream/.test(type) ? body.pipe(signed(id)) : body).pipe(res);
  }
  const events = shape.answer(eventsOf(reply.body), ask);
  if (!asked.stream) return send(res, 200, await whole(events));
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for await (const e of events) {
    if (e.type === 'message_start') e.message.id = idOf(id);
    res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  }
  res.end();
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
function open(providers, keyOf, kept, log) {
  kept.secret ||= crypto.randomBytes(24).toString('hex');
  const server = http.createServer((req, res) => handle(req, res, providers, kept.secret, keyOf).catch(e => {
    if (res.destroyed) return;
    if (!(e instanceof Refused)) log('request failed: ' + e.message);
    if (res.headersSent) return res.destroy();
    const status = e.status || 502;
    send(res, status, { type: 'error', error: { type: TYPES[status] || 'api_error', message: e.message, ...(e.code && { details: { error_code: e.code } }) } });
  }));
  return new Promise((resolve, reject) => {
    // Another program can have taken the port in the meantime.
    server.on('error', e => { if (e.code === 'EADDRINUSE' && kept.port) { kept.port = 0; server.listen(0, '127.0.0.1'); } else reject(e); });
    server.listen(kept.port || 0, '127.0.0.1');
    server.once('listening', () => {
      kept.port = server.address().port;
      // "opus" and the other short names mean the chat's own model there, so agents that ask for one still work.
      const names = (id, model) => Object.fromEntries([['OPUS', model], ['SONNET', model], ['FABLE', model], ['HAIKU', providers[id].small || model]].map(([k, v]) => [`ANTHROPIC_DEFAULT_${k}_MODEL`, v]));
      // Claude Code takes a model it doesn't know for one with room for 200k tokens. One on this PC often has less.
      const room = (id, model) => { const n = (providers[id].rooms || {})[model]; return n && n < 200000 ? { CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(n) } : {}; };
      resolve({ env: (id, model) => ({ ANTHROPIC_BASE_URL: `http://127.0.0.1:${kept.port}/${id}`, ANTHROPIC_AUTH_TOKEN: kept.secret, ...names(id, model), ...room(id, model) }), close: () => { server.close(); server.closeAllConnections(); } });
    });
  });
}

module.exports = { open, signed, plain };
