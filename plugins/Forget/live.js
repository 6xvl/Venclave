const fs = require('node:fs');
const path = require('node:path');
const { busy } = require('../_core/Claude/App/chats');
const { caller, locate, read, plan, rewrite } = require('./rows');

const readers = ['readTranscriptForRenderer', 'getTranscript', 'getTranscriptTail', 'getTranscriptPage', 'getTranscriptToCopy'];
const required = [...readers, 'applyModelByRestart', 'warmSession', 'canRestartForModelNow', 'restartLosesWorkKind'];
const limits = 'Other tool inputs are unchanged. Screen history and a local Venclave copy retain the originals. No changes to memory files, CLAUDE.md, account data or other chats.';

const { wrap } = require('../_core/engines');

function live(app, root, folder, notify, delay = 1000, timeout = 10000) {
  const jobs = new Map(), wraps = new Map();
  let stopped = false, undo;
  const store = session => path.join(folder, session + '.json');
  const saved = session => new Map(fs.existsSync(store(session)) ? JSON.parse(read(store(session))) : []);
  const supported = () => required.every(name => typeof app[name] === 'function') &&
    [app.permissionBroker, app.userDialogBroker].every(b => !b || typeof b.hasPendingFor === 'function');

  if (supported()) for (const name of readers) {
    const original = app[name];
    function wrapped(...args) {
      const renderer = name === 'readTranscriptForRenderer';
      const id = renderer ? args[0]?.sessionId : args[0];
      const session = app.sessions?.get(id)?.cliSessionId;
      let rows;
      try {
        if (!stopped && caller(app.sessions, session)?.id === id) rows = saved(session);
      } catch {}
      if (!rows?.size) return original.apply(this, args);
      if (renderer) args[1] = -1;
      const show = result => {
        const messages = Array.isArray(result) ? result : result?.messages;
        if (stopped || !Array.isArray(messages)) return result;
        const visible = messages.map(row => {
          const copy = rows.get(row?.uuid);
          if (!copy || !row.message) return row;
          const visible = { ...row, message: { ...row.message, content: copy.original } };
          if (Object.hasOwn(copy, 'result')) visible.toolUseResult = copy.result;
          return visible;
        });
        return Array.isArray(result) ? visible : { ...result, messages: visible };
      };
      const result = original.apply(this, args);
      return result?.then ? result.then(show) : show(result);
    }
    app[name] = wrapped;
    wraps.set(name, { wrapped, original });
  }
  const intact = () => !stopped && supported() && readers.every(name => app[name] === wraps.get(name)?.wrapped);
  function waiting(id, chat) {
    return chat.isRunning || chat.hasPendingApproval || chat.liveStatus === 'awaiting' ||
      [chat.pendingPermissions, chat.queuedMessages, chat.messageQueue, chat.pendingMessages, chat.queue, chat.queuedMessage]
        .some(q => q && (q.size ?? q.length ?? q)) ||
      [app.permissionBroker, app.userDialogBroker].some(b => b?.hasPendingFor(id));
  }
  function run(session, input) {
    const target = caller(app.sessions, session);
    if (!target) return 'No unique open local chat.';
    const { id, chat } = target;
    const list = input.do === 'list', restore = input.do === 'restore';
    if (!list && !intact()) return 'This app lacks the required chat controls. Nothing changed.';
    if (!list && jobs.has(session)) return 'A context change is already waiting.';
    const file = locate(root, session);
    if (!file) return 'No unique local transcript.';
    const { count, totalBytes, largest } = plan(read(file), input, list ? undefined : saved(session));
    if (list) return { totalBytes, largest };
    const valid = () => intact() && caller(app.sessions, session)?.chat === chat && app.sessions.get(id) === chat;
    const ready = () => valid() && !chat.query && !waiting(id, chat) && locate(root, session) === file;
    let tries = 0;
    const later = () => jobs.set(session, setTimeout(attempt, delay));
    async function attempt() {
      let line, changed, failure, how;
      async function swap() {
        let timer;
        try {
          const limit = new Promise(resolve => { timer = setTimeout(resolve, timeout); });
          if (await Promise.race([chat.lastCliExit?.exited, limit]) !== true) throw Error('Engine still running');
          if (!ready()) throw Error('Transcript changed');
          changed = rewrite(file, input, store(session), ready);
        } catch (e) { failure = e; } finally { clearTimeout(timer); }
      }
      try {
        if (!valid()) throw Error('Chat changed');
        if (undo || waiting(id, chat) || (chat.query && busy(app, chat))) return later();
        if (chat.query) {
          let pending;
          undo = wrap(app, 'warmSession', original => function (...args) {
            if (args[0] !== id) return original.apply(this, args);
            pending ??= swap();
            return pending.then(() => original.apply(this, args));
          });
          let timer;
          const limit = new Promise(resolve => { timer = setTimeout(resolve, 3 * timeout, 'late'); });
          try { how = await Promise.race([app.applyModelByRestart(id, chat.model), limit]); }
          finally { clearTimeout(timer); undo(); undo = null; }
          await pending;
          if (!pending && how === 'late') throw Error('The restart takes too long');
          if (!valid()) throw Error('Chat changed');
          if (!pending && how === 'busy') return later();
          if (!pending && (how === 'restarted' || chat.query)) throw Error('Restart skipped the edit');
        }
        if (!failure && changed === undefined) await swap();
        if (failure) throw failure;
      } catch (e) {
        if (valid() && ++tries < 3 && e.message === 'Transcript changed') return later();
        line = `Context change cancelled: ${e.code || e.message}. Nothing changed.`;
      }
      if (changed !== undefined) {
        let left = 'remaining count unavailable';
        try {
          const check = plan(read(file), input, saved(session));
          left = (restore ? saved(session).size : check.protectedMatches + check.count) + ' left';
          if (check.protectedMatches) left += ' in protected metadata, media or tool inputs';
        } catch {}
        line = `${restore ? 'Restored' : 'Forgot'} ${changed} ${restore ? 'rows' : 'places'}, ${left}.`;
        if (how !== 'restarted' && !chat.query) line += ' Resumes on the next message.';
      }
      jobs.delete(session);
      if (!stopped) notify(line);
    }
    later();
    return `${restore ? 'Restore' : 'Forget'} after this answer: ${count} ${restore ? 'rows' : 'matching places'} so far. ${limits}`;
  }
  function stop() {
    stopped = true;
    undo?.();
    for (const timer of jobs.values()) clearTimeout(timer);
    for (const [name, { wrapped, original }] of wraps) if (app[name] === wrapped) app[name] = original;
  }
  return { run, stop };
}

module.exports = { live };
