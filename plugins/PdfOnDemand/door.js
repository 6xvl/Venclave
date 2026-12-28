// Where the chats ask: MCP over HTTP on this computer only, and only for those who know the key.
const http = require('http');
const crypto = require('crypto');

// Every chat asks these when it begins. The answers don't change, so the server isn't started for them.
const SAME = new Set(['tools/list', 'resources/list', 'resources/templates/list', 'prompts/list']);
const LIMIT = 256 * 1024 * 1024, ROOTS_MS = 5000;

// `known()`: what was learned from the version there is now. `away`: a chat that was silent for so long is forgotten.
function open({ port, key, server, known, learned, sessions, away, log }) {
  const allowed = Buffer.from('Bearer ' + key);
  const reply = (res, code, body, session) => {
    res.writeHead(code, { 'content-type': 'application/json', ...(session ? { 'mcp-session-id': session } : {}) });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const learn = async (what, ask) => {
    const all = known();
    if (all[what] === undefined) { all[what] = await ask(); learned(); }
    return all[what];
  };
  // The folders of a chat are asked from the chat itself, inside the answer to its first real question.
  const folders = (session, send) => new Promise(done => {
    const id = 'roots-' + crypto.randomUUID();
    const end = roots => { clearTimeout(timer); session.waits.delete(id); done(roots); };
    const timer = setTimeout(() => end(null), ROOTS_MS);
    session.waits.set(id, end);
    send({ jsonrpc: '2.0', id, method: 'roots/list' });
  });

  // Nobody says that a chat has ended. Its folders end with it; one that comes back is asked for them again.
  async function forget() {
    let any = false;
    for (const [name, s] of sessions) if (!s.asked.size && Date.now() - s.last > away) { any = any || !!(s.roots && s.roots.length); sessions.delete(name); }
    if (any) await server.refresh();
  }

  async function handle(m, session, name, res) {
    const answer = result => ({ jsonrpc: '2.0', id: m.id, result });
    if (m.method === 'ping') return answer({});
    if (m.method === 'initialize') {
      const hello = await learn('initialize', async () => { await server.start(); server.rest(); return server.hello; });
      session.roots = m.params?.capabilities?.roots ? undefined : [];
      return answer({ ...hello, protocolVersion: ['2025-03-26', '2025-06-18'].includes(m.params?.protocolVersion) ? m.params.protocolVersion : hello.protocolVersion });
    }
    if (SAME.has(m.method)) {
      // One without prompts, for example, says so with an error, and that stays so too.
      const said = await learn(m.method, () => server.ask(m.method, m.params).then(ok => ({ ok }), e => { if (!e.rpc) throw e; return { no: e.rpc }; }));
      return said.no ? { jsonrpc: '2.0', id: m.id, error: said.no } : answer(said.ok);
    }
    await forget();
    if (session.roots === undefined) {
      if (!res.headersSent) res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'mcp-session-id': name });
      const roots = await folders(session, x => res.write('event: message\ndata: ' + JSON.stringify(x) + '\n\n'));
      if (roots) { session.roots = roots; await server.refresh(); }
    }
    return answer(await server.ask(m.method, m.params, id => session.asked.set(m.id, id)));
  }

  async function take(m, name, res) {
    // After a restart of this plugin the chats still have their old name, and go on with it.
    const session = sessions.get(name) || { waits: new Map(), asked: new Map(), roots: undefined };
    sessions.set(name, session);
    session.last = Date.now();
    if (m.method === undefined) {
      const wait = session.waits.get(m.id);
      if (wait) wait(Array.isArray(m.result?.roots) ? m.result.roots : null);
      return reply(res, 202);
    }
    if (m.id === undefined) {
      if (m.method === 'notifications/roots/list_changed') session.roots = undefined;
      if (m.method === 'notifications/cancelled') server.cancel(session.asked.get(m.params?.requestId), m.params?.reason);
      return reply(res, 202);
    }
    let out;
    res.on('close', () => { if (!res.writableEnded) server.cancel(session.asked.get(m.id), 'the chat is gone'); });
    try { out = await handle(m, session, name, res); }
    catch (e) { out = { jsonrpc: '2.0', id: m.id, error: e.rpc || { code: -32000, message: e.message } }; }
    session.asked.delete(m.id);
    session.last = Date.now();
    if (res.headersSent) res.end('event: message\ndata: ' + JSON.stringify(out) + '\n\n'); else reply(res, 200, out, name);
  }

  const web = http.createServer((req, res) => {
    const auth = Buffer.from(req.headers.authorization || '');
    // A page in a browser always says where it comes from; a chat never does.
    if (req.headers.origin || auth.length !== allowed.length || !crypto.timingSafeEqual(auth, allowed)) return reply(res, 403);
    if (req.method === 'DELETE') {
      if (sessions.delete(req.headers['mcp-session-id'])) server.refresh();
      return reply(res, 200);
    }
    if (req.method !== 'POST') return reply(res, 405);
    const parts = [];
    let size = 0;
    req.on('data', d => { size += d.length; if (size > LIMIT) req.destroy(); else parts.push(d); });
    req.on('error', () => {});
    req.on('end', () => {
      let m;
      try { m = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch (e) {}
      if (!m || typeof m !== 'object' || Array.isArray(m)) return reply(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'one message, please' } });
      take(m, m.method === 'initialize' ? crypto.randomUUID() : String(req.headers['mcp-session-id'] || 'none'), res).catch(e => { log(e.message); res.destroy(); });
    });
  });
  web.requestTimeout = 0;
  return new Promise((yes, no) => { web.once('error', no); web.listen(port, '127.0.0.1', () => { web.off('error', no); web.on('error', e => log(e.message)); yes(web); }); });
}
module.exports = { open };
