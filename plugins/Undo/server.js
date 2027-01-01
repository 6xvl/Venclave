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
  let pictures, asked = 0;
  const waiting = new Map();
  const worker = () => {
    if (pictures) return pictures;
    const made = pictures = new Worker(require.resolve('./pictures'), { workerData: { pictures: data } });
    const gone = () => { if (pictures === made) pictures = null; for (const tell of waiting.values()) tell(null); };
    made.on('message', ({ ready, open }) => waiting.get(ready)?.(open)).on('error', gone).on('exit', gone).unref();
    return made;
  };
  // The chats that are at work, once all pictures up to now are there.
  const atWork = () => pictures ? new Promise(resolve => {
    const id = ++asked, clock = setTimeout(() => done(null), 20_000), done = open => { clearTimeout(clock); waiting.delete(id); resolve(open); };
    waiting.set(id, done);
    pictures.postMessage({ ready: id });
  }) : [];
  const note = async (req, res, session) => {
    try {
      let text = '';
      for await (const part of req) if ((text += part).length > 5e6) return res.writeHead(413).end();
      const { begin, end } = JSON.parse(text);
      worker().postMessage({ turn: { session, begin, end } });
      res.writeHead(204).end();
    } catch { res.writeHead(400).end(); }
  };
  const answer = async (req, res) => {
    const url = URL.parse(req.url, 'http://127.0.0.1');
    const q = url?.searchParams, session = q?.get('session') || '';
    const auth = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '');
    if (req.method !== 'POST' || !['/undo', '/turn'].includes(url?.pathname) || !uuid.test(session) || !auth ||
        !timingSafeEqual(Buffer.from(auth[1], 'hex'), token(session))) return res.writeHead(404).end();
    // A new chat is not in the app's list yet when its first turn begins.
    if (url.pathname === '/turn') return note(req, res, session);
    if (![...sessions().values()].some(chat => chat.cliSessionId === session && !chat.isArchived)) return res.writeHead(404).end();
    const back = Number(q.get('back') ?? 1);
    if (!Number.isSafeInteger(back) || back < 1) return res.writeHead(400).end();
    if (state.busy.has(session)) return res.end('Undo in progress. Check files before retrying.');
    state.busy.add(session);
    const open = await atWork();
    if (!open) { state.busy.delete(session); return res.end('The picture of the files is not done yet. Nothing was changed. Try again in a moment.'); }
    const workerData = { home, data, session, back, open, files: q.getAll('file'), apply: q.get('apply') === 'true', redo: q.get('redo') === 'true' };
    try {
      const worker = new Worker(require.resolve('./undo'), { workerData });
      let reply = 'Undo failed. Check files before retrying.';
      worker.once('message', ({ text, undone }) => { reply = text; if (undone?.length) pictures?.postMessage({ undone: { session, files: undone } }); });
      worker.once('error', () => {});
      worker.once('exit', () => { state.busy.delete(session); res.end(reply); });
    } catch { state.busy.delete(session); res.end('Undo could not start.'); }
  };
  const port = await (state.port ||= listen().catch(error => { state.port = 0; throw error; }));
  state.answer = answer;
  return {
    env(id) {
      if (uuid.test(id || '')) return { VENCLAVE_UNDO_PORT: String(port), VENCLAVE_UNDO_TOKEN: token(id).toString('hex') };
    },
    close() { if (state.answer === answer) state.answer = null; pictures?.terminate(); },
  };
}
module.exports = { open };
