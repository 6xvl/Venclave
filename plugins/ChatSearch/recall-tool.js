const http = require('node:http');
const { lookup, recallId } = require('../Providers/catalog');
const { toolId } = require('../Providers/tool-catalog');
const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');

const unavailable = 'Recall is unavailable; read the file or run the command again.';
const picture = 'Recall cannot return this picture; open the original or run the tool again.';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX = 24_000;

function split(line) {
  const chunks = [];
  let start = 0, end = 0, bytes = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (bytes + size > MAX) { chunks.push(line.slice(start, end)); start = end; bytes = 0; }
    bytes += size;
    end += char.length;
  }
  chunks.push(line.slice(start));
  return chunks;
}

function output(value, from, count, part) {
  if (value === undefined) return unavailable;
  if (value === null) return 'That output was not found; read the file or run the command again.';
  if (value.pending) return 'That output is still pending; wait for the tool to finish and try again.';
  if (value.changed) return 'That output changed; read the file or run the command again.';
  if (value.ambiguous) return 'That ID matches different outputs; run the tool again.';
  if (Array.isArray(value)) {
    if (value.every(block => block?.type === 'text' && typeof block.text === 'string')) value = value.map(block => block.text).join('');
    else {
      const blocks = value.map(block => {
        if (block?.type === 'text' && typeof block.text === 'string') return { type: 'text', text: block.text };
        const source = block?.source;
        if (block?.type === 'image' && source?.type === 'base64' && /^image\/(png|jpeg|gif|webp)$/.test(source.media_type) && typeof source.data === 'string') {
          return { type: 'image', mimeType: source.media_type, data: source.data };
        }
      });
      return blocks.every(Boolean) && Buffer.byteLength(JSON.stringify(blocks)) <= MAX ? blocks : picture;
    }
  }
  if (typeof value !== 'string') return unavailable;
  if (part === 1 && from === 1 && count === undefined && Buffer.byteLength(value) <= MAX) return value;
  const lines = value.match(/[^\n]*\n|[^\n]+$/g) || [''];
  if (from > lines.length) return 'That line is past the end; recall from an earlier line.';
  let end = from - 1, bytes = 0;
  while (end < Math.min(lines.length, from - 1 + (count ?? 400))) {
    bytes += Buffer.byteLength(lines[end]);
    if (bytes > MAX) break;
    end++;
  }
  if (end < from || part > 1) {
    const pieces = split(lines[from - 1]);
    if (part > pieces.length) return 'That part is past the end; recall from an earlier part.';
    const more = part < pieces.length ? `, go on with from: ${from}, part: ${part + 1}`
      : from < lines.length ? `, go on with from: ${from + 1}` : '';
    return `line ${from}, part ${part} of ${pieces.length}${more}\n${pieces[part - 1]}`;
  }
  const text = lines.slice(from - 1, end).join('');
  if (from === 1 && end === lines.length) return text;
  return `lines ${from} to ${end} of ${lines.length}${end < lines.length ? `, go on with from: ${end + 1}` : ''}\n${text}`;
}

function scope(sessions, session) {
  const ids = chat => [chat.cliSessionId, ...(chat.priorCliSessionIds || [])].filter(id => uuid.test(id || ''));
  const owners = [...sessions.values()].filter(chat => ids(chat).includes(session));
  if (owners.length !== 1) return [];
  return ids(owners[0]).filter(id => [...sessions.values()].every(chat => chat === owners[0] || !ids(chat).includes(id)));
}

const kept = globalThis[Symbol.for('venclave.ChatSearch.recall')] ||= { secret: randomBytes(32) };
const token = session => createHmac('sha256', kept.secret).update(session).digest();

// Running engines keep the port, so it is never given up while the app runs: another program could take it and answer them.
async function listen() {
  const server = http.createServer((req, res) => kept.answer ? kept.answer(req, res) : res.writeHead(404).end());
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  server.unref();
  return server.address().port;
}

async function open(sessions, recall) {
  const answer = async (req, res) => {
    const url = URL.parse(req.url, 'http://127.0.0.1');
    if (!url) return res.writeHead(400).end();
    const session = url.searchParams.get('session') || '';
    const auth = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '');
    if (req.method !== 'POST' || !uuid.test(session) || !auth || !timingSafeEqual(Buffer.from(auth[1], 'hex'), token(session))) return res.writeHead(404).end();
    if (url.pathname === '/ready') return res.writeHead(204).end();
    const id = url.searchParams.get('id') || '', from = Number(url.searchParams.get('from') ?? 1);
    const count = url.searchParams.has('lines') ? Number(url.searchParams.get('lines')) : undefined;
    const part = Number(url.searchParams.get('part') ?? 1);
    const valid = n => Number.isSafeInteger(n) && n >= 1;
    if (url.pathname !== '/recall' || !/^toolu_[\w-]{1,200}$/.test(id) || !valid(from) || !valid(part) || (count !== undefined && !valid(count))) return res.writeHead(400).end();
    try {
      const chats = scope(sessions(), session);
      const value = !chats.length ? undefined : (recallId.test(id) || toolId.test(id)) ? lookup(session, id) : await recall(chats, id);
      res.end(JSON.stringify(output(value, from, count, part)));
    } catch { res.end(JSON.stringify(unavailable)); }
  };
  const port = await (kept.port ||= listen().catch(error => { kept.port = undefined; throw error; }));
  kept.answer = answer;
  return {
    env(session) {
      if (uuid.test(session || '')) return { VENCLAVE_RECALL_PORT: String(port), VENCLAVE_RECALL_TOKEN: token(session).toString('hex') };
    },
    close() { if (kept.answer === answer) kept.answer = undefined; },
  };
}

module.exports = { open };
