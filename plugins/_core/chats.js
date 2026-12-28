// Claude's chats in the main process.
//   manager(modules)       Claude's own object with all chats, or null
//   reload(app, id, done)  starts the engine of one chat anew, as soon as that costs it nothing. Gives back how to call it off,
//                          which says false when the restart has begun and can't be stopped any more. `waits(why)` hears what it
//                          waits for: 'answer', 'background', 'loop' or 'other'
function manager(modules) {
  for (const m of Object.values(modules)) {
    let found;
    try { found = m.exports && m.exports.claudeCodeSessionManager; } catch (e) { continue; }
    if (found) return found;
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

function reload(app, id, done, waits = () => {}, every = 1000) {
  let timer = null, off = false, begun = false, said = '';
  const end = (error, how) => { if (!off) { off = true; done(error, how); } };
  const look = async () => {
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

module.exports = { manager, reload };
