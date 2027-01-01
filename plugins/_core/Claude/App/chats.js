// Claude's chats in the main process.
//   manager(modules)       Claude's own object with all chats, or null
//   reload(app, id, done)  starts the engine of one chat anew, as soon as that costs it nothing. Gives back how to call it off,
//                          which says false when the restart has begun and can't be stopped any more. `waits(why)` hears what it
//                          waits for: 'answer', 'background', 'loop' or 'other'. It ends by itself once `still()` says no
//   give(find, folder)     the add-on in `folder` for every chat that is open on this PC, while it runs: a chat reads its add-ons
//                          only when its engine starts, and one with work in the background may not start anew for days. An engine
//                          that can't take it is started anew when that costs nothing. Given again, a changed one is read again.
//                          `find()` gives the app, or null while it isn't there yet. Gives back how to call it off
const list = require('./point')('the list of chats', 'Reload, Inbox, live chat tools, phone files and per-chat limits and costs', ['claudeCodeSessionManager']);
let since, reported;
function ready({ app, webContents }) {
  return app?.isReady?.() && webContents?.getAllWebContents().some(wc => {
    try { return !wc.isLoadingMainFrame() && /^https:\/\/claude\.ai\/epitaxy\/local_[\w-]+/.test(wc.getURL()); } catch { return false; }
  });
}

function manager(modules, ctx) {
  for (const m of Object.values(modules)) {
    let found;
    try { found = m.exports && m.exports.claudeCodeSessionManager; } catch (e) { continue; }
    if (found) { since = undefined; return found; }
  }
  if (ctx && !reported) {
    if (!ready(ctx.electron)) since = undefined;
    else if (Date.now() - (since ??= Date.now()) >= 10000) {
      reported = true;
      require('../report').tell(ctx, { page: 'app', ...list, tell: true });
    }
  }
  return null;
}

// Claude restarts a chat between two answers, also while a command of it runs in the background, and that ends the command.
// So its other check, for what would be lost, has to agree. `asWait` also counts the moment after background work has ended and
// before Claude's answer to it begins, which a restart would cut off. It leaves out some loops, so both are asked.
function busy(app, chat) {
  if (!app.canRestartForModelNow(chat)) return 'answer';
  const now = Date.now(), loses = app.restartLosesWorkKind(chat, now) ?? app.restartLosesWorkKind(chat, now, { asWait: true });
  return loses === undefined ? '' : { turn: 'answer', background_task: 'background', loop: 'loop' }[loses] || 'other';
}

function reload(app, id, done, waits = () => {}, every = 1000, still = () => true) {
  let timer = null, off = false, begun = false, said = '';
  const end = (error, how) => { if (!off) { off = true; done(error, how); } };
  const look = async () => {
    if (!still()) return end(null, 'next');
    try {
      const chat = app.sessions.get(id);
      if (!chat || chat.isArchived) throw new Error('This chat is not open any more.');
      if (!chat.backend || chat.backend.kind !== 'local') throw new Error('Only a chat on this PC can be reloaded.');
      if (!chat.query) return end(null, 'next');   // no engine runs: the next message starts a new one anyway
      // The same model again is Claude's own way to restart just this chat.
      const why = busy(app, chat);
      if (why && why !== said) waits(said = why);
      begun = !why;
      const how = begun ? await app.applyModelByRestart(id, chat.model) : 'busy';
      begun = false;
      if (how !== 'busy') return end(null, how === 'restarted' ? 'now' : 'next');
    } catch (e) { return end(e); }
    if (!off) timer = setTimeout(look, every);
  };
  look();
  return () => { if (begun) return false; off = true; clearTimeout(timer); return true; };
}

const turns = new WeakMap();   // one add-on after the other for each engine
function give(find, folder, { log = () => {}, every = 2000 } = {}) {
  let off = false, tries = 60;
  const offs = [], timers = new Set();
  const later = fn => { const t = setTimeout(() => { timers.delete(t); if (!off) fn(); }, every); timers.add(t); };
  const ask = query => query.reloadPlugins({ addPlugins: [{ type: 'local', path: folder }], refuseIfBusy: true })
    .then(() => 'given', e => e && e.errorCode === 'reload_plugins_busy' ? 'busy' : 'no');
  const one = (app, id, query) => {
    const still = () => !off && app.sessions.get(id)?.query === query;   // another engine since then was started with the add-on already
    const turn = (turns.get(query) || Promise.resolve()).then(async () => {
      if (!still()) return;
      const said = typeof query.reloadPlugins === 'function' ? await ask(query) : 'no';
      if (!still()) return;
      if (said === 'busy') later(() => one(app, id, query));
      else if (said === 'no') offs.push(reload(app, id, error => { if (error) log('a chat gets what is new only when it is reloaded: ' + error.message); }, undefined, every, still));
    });
    turns.set(query, turn);
  };
  const start = () => {
    const app = find();
    if (!app) { if (tries--) later(start); return; }
    for (const [id, chat] of app.sessions) if (chat.query && !chat.isArchived && chat.backend?.kind === 'local') one(app, id, chat.query);
  };
  start();
  return () => { off = true; timers.forEach(clearTimeout); offs.forEach(f => f()); };
}

module.exports = { list, manager, busy, reload, give };
