const http = require('node:http');
const { Worker } = require('node:worker_threads');
const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const state = globalThis[Symbol.for('venclave.Undo')] ||= { secret: randomBytes(32), port: 0, busy: new Set() };
const token = id => createHmac('sha256', state.secret).update(id).digest();

// Engines retain their credentials while the plugin is disabled. Never release the port to another listener.
async function listen() {
  const server = http.createServer((req, res) => state.answer ? state.answer(req, res) : res.writeHead(404).end());
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  server.unref();
  return server.address().port;
}

async function open(sessions, home, data) {
  const answer = (req, res) => {
    const url = URL.parse(req.url, 'http://127.0.0.1');
    const q = url?.searchParams, session = q?.get('session') || '';
    const auth = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '');
    if (req.method !== 'POST' || url?.pathname !== '/undo' || !uuid.test(session) || !auth ||
        !timingSafeEqual(Buffer.from(auth[1], 'hex'), token(session)) ||
        ![...sessions().values()].some(chat => chat.cliSessionId === session && !chat.isArchived)) return res.writeHead(404).end();
    const back = Number(q.get('back') ?? 1);
    if (!Number.isSafeInteger(back) || back < 1) return res.writeHead(400).end();
    if (state.busy.has(session)) return res.end('Undo in progress. Check files before retrying.');
    const workerData = { home, data, session, back, apply: q.get('apply') === 'true', redo: q.get('redo') === 'true' };
    try {
      const worker = new Worker(require.resolve('./undo'), { workerData });
      state.busy.add(session);
      let reply = 'Undo failed. Check files before retrying.';
      worker.once('message', text => { reply = text; });
      worker.once('error', () => {});
      worker.once('exit', () => { state.busy.delete(session); res.end(reply); });
    } catch { res.end('Undo could not start.'); }
  };
  const port = await (state.port ||= listen().catch(error => { state.port = 0; throw error; }));
  state.answer = answer;
  return {
    env(id) {
      if (uuid.test(id || '')) return { VENCLAVE_UNDO_PORT: String(port), VENCLAVE_UNDO_TOKEN: token(id).toString('hex') };
    },
    close() { if (state.answer === answer) state.answer = null; },
  };
}
module.exports = { open };
