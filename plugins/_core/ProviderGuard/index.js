// Chats with models of other providers never start with Claude's address and login, also while the Providers plugin starts, is off
// or was deleted. Their engines are sent here instead. This passes on what Providers can answer, and else says what to do.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { definePlugin } = require('../../_api');
const { manager, reload } = require('../Claude/App/chats');
const { chats, engines, starters } = require('../Claude/App/engines');
const { known: knownIn } = require('../known');

const kept = globalThis[Symbol.for('venclave.Providers')] ||= {};   // the router's port and key
const AGAIN = 2000, TRIES = 60;
let active = null;

// Whether Providers is there, answers, or will.
function providers(ctx) {
  const entry = globalThis.__claudePlugins?.entries.get('Providers');
  let on = false;
  try { on = JSON.parse(fs.readFileSync(path.join(ctx.userDir, 'plugins.json'), 'utf8').replace(/^\uFEFF/, '')).Providers === true; } catch (e) {}
  const there = fs.existsSync(path.join(ctx.pluginDir, '../../Providers'));
  return { there, up: !!(entry && entry.started), coming: there && on && !(entry && entry.error) };
}

module.exports = definePlugin({
  name: 'ProviderGuard',
  description: 'Keeps chats with other providers away from Claude, also while the Providers plugin is off.',
  async start(ctx) {
    const turn = active = { undo: [] }, data = path.join(ctx.userDir, 'data');
    const modules = require('../Claude/App/modules').required(ctx);
    let before = {};
    try { before = JSON.parse(fs.readFileSync(path.join(data, 'Providers/providers.json'), 'utf8')); } catch (e) {}
    fs.mkdirSync(data, { recursive: true });
    const known = knownIn(path.join(data, 'ProviderModels.json'), before);
    kept.secret ||= crypto.randomBytes(24).toString('hex');
    turn.undo.push(engines(starters(ctx.electron, modules), known.of, id => ({ ANTHROPIC_BASE_URL: `http://127.0.0.1:${kept.guard || 1}/${id}`, ANTHROPIC_AUTH_TOKEN: kept.secret }), null));

    const server = http.createServer((req, res) => {
      const say = (status, message) => { req.resume(); res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ type: 'error', error: { type: status === 400 ? 'invalid_request_error' : 'overloaded_error', message } })); };
      if (req.headers.authorization !== 'Bearer ' + kept.secret) return say(403, 'Only for chats of this PC.');
      if (kept.open) {
        const on = http.request({ host: '127.0.0.1', port: kept.port, path: req.url, method: req.method, headers: req.headers }, reply => { res.writeHead(reply.statusCode, reply.headers); reply.pipe(res); reply.on('error', () => res.destroy()); });
        on.on('error', () => { if (res.headersSent) res.destroy(); else say(503, 'Providers is starting again.'); });
        res.on('close', () => on.destroy());
        return req.pipe(on);
      }
      const { there, coming } = providers(ctx), name = known.providers()[req.url.split('/')[1]]?.name || 'The provider of this model';
      if (coming) return say(503, 'Providers is starting.');   // Claude Code tries again by itself
      say(400, `${name} can't answer: the Providers plugin is ${there ? 'off. Turn it on in Venclave' : 'not there any more. Put it back'}, or pick another model for this chat. Nothing was sent.`);
    });
    turn.undo.push(() => { server.close(); server.closeAllConnections(); });
    // The same port again, for chats that are open. Another program can have taken it.
    await new Promise((done, fail) => {
      server.once('listening', done).on('error', e => { if (e.code === 'EADDRINUSE' && kept.guard) { kept.guard = 0; server.listen(0, '127.0.0.1'); } else fail(e); });
      server.listen(kept.guard || 0, '127.0.0.1');
    });
    if (active !== turn) return;
    kept.guard = server.address().port;

    const look = left => {
      const app = manager(modules, ctx);
      if (app && !turn.app) {
        turn.app = app;
        known.seed([...app.sessions.values()].map(c => c.model));
        // The app has to go on knowing the models of its chats, or it doesn't start them again.
        turn.undo.push(chats(app, known.of, () => [...app.sessions.values()].map(c => c.model).filter(known.of), true).off);
      }
      const { up, coming } = providers(ctx);
      if (app && up) return;   // it starts them again itself
      if (app && !coming) {
        // The app opens its last chats before there are plugins. Those engines still have Claude's address.
        for (const c of app.sessions.values()) if (c.query && c.backend?.kind === 'local' && known.of(c.model)) turn.undo.push(reload(app, c.sessionId, e => { if (e) ctx.log('a chat could not be started again: ' + e.message); }));
        return;
      }
      if (left) turn.timer = setTimeout(() => { try { look(left - 1); } catch (e) { ctx.log(e.message); } }, AGAIN);
    };
    look(TRIES);
  },
  stop() {
    if (active) { clearTimeout(active.timer); active.undo.reverse().forEach(f => f()); }
    active = null;
  },
});
