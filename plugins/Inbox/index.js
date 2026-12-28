// Claude's chats as an inbox: what waits for you on top, what is done put away, what can wait comes back by itself.
// page.js draws it in the sidebar; what was done with the chats is kept here, in %APPDATA%\Venclave\data.
const fs = require('fs');
const path = require('path');
const { definePlugin } = require('../_api');

const { manager } = require('../_core/chats');
const { models } = require('./models');

const KEEP = 90 * 24 * 60 * 60 * 1000;   // a chat that is gone this long is forgotten; page.js marks the others every day
let active = null;

// What the app itself knows of its chats. A loop that sleeps until its next time doesn't work, and null is "not known".
function activity(app, ids, now) {
  const rows = Object.create(null), ask = f => { try { return f() ?? null; } catch { return null; } }, WORK = ['turn', 'background_task', 'agent_run'];
  for (const id of ids) {
    const chat = ask(() => app.sessions.get(id));
    if (!chat) continue;
    const session = chat.sessionId || id;
    const asks = [ask(() => app.permissionBroker.hasPendingFor(session)), ask(() => app.userDialogBroker.hasPendingFor(session))];
    const work = [ask(() => app.restartLosesWorkKind(chat, now) || ''), ask(() => app.sessionLosableWork.localWorkKind(chat, now) || '')];
    rows[id] = {
      asks: asks.some(Boolean) || (asks.includes(null) ? null : false),
      works: !!chat.isRunning || work.some(kind => WORK.includes(kind)) || (work.includes(null) ? null : false),
    };
  }
  return rows;
}

function clean(data) {
  const chats = {};
  for (const [id, m] of Object.entries(data.chats || {})) if (m && Date.now() - (m.touched || 0) < KEEP) chats[id] = m;
  return { on: data.on !== false, folded: data.folded || {}, chats };
}

module.exports = definePlugin({
  name: 'Inbox',
  description: 'Your chats as an inbox: settle what is done, snooze what can wait, and see what needs you.',
  defaultEnabled: true,
  async start(ctx) {
    const st = { pages: new Map(), kept: await ctx.venclave.get('inbox') };
    const model = await models(ctx).catch(() => null);
    const script = '(function(){' + ['../_core/icons.js', 'rules.js', 'page.js'].map(f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8')).join('\n') + '\n})();0';
    const { app, webContents } = ctx.electron;
    const claude = wc => { try { return !wc.isDestroyed() && new URL(wc.getURL()).origin === 'https://claude.ai'; } catch (e) { return false; } };
    const run = (wc, code) => claude(wc) ? Promise.resolve(wc.executeJavaScript(code, true)) : Promise.reject(new Error('no page'));
    const load = wc => run(wc, `window.__VenclaveInbox && window.__VenclaveInbox.load(${JSON.stringify(st.kept)});0`);
    // Waits in the page until there is something to keep, again and again. A new page begins a new wait.
    const listen = async (wc, turn) => {
      while (active === st && st.pages.get(wc)?.turn === turn) {
        const said = await run(wc, 'window.__VenclaveInbox ? window.__VenclaveInbox.next() : null');
        if (!said || active !== st) return;
        st.kept = clean(JSON.parse(said));
        // If it can't be written now, the next change writes everything again.
        try { await ctx.venclave.set('inbox', st.kept); } catch (e) { console.error('[Inbox] not saved: ' + e.message); }
        for (const other of st.pages.keys()) if (other !== wc) load(other).catch(() => {});
      }
    };
    const track = wc => {
      const page = { turn: 0 };
      page.ready = () => {
        if (active !== st || !claude(wc)) return;
        const turn = ++page.turn;
        page.rows = undefined;
        const boot = model ? `${script};window.__VenclaveInbox?.modelAssets(${JSON.stringify(model.logos)});0` : script;
        run(wc, boot).then(() => load(wc)).then(() => listen(wc, turn)).catch(() => {});
      };
      page.gone = () => st.pages.delete(wc);
      st.pages.set(wc, page);
      wc.on('dom-ready', page.ready);
      wc.once('destroyed', page.gone);
      page.ready();
    };
    let sessions;
    const poll = async () => {
      for (const [wc, page] of st.pages) {
        if (active !== st) return;
        try {
          const turn = page.turn;
          const ids = await run(wc, 'window.__VenclaveInbox?.modelIds()');
          if (!Array.isArray(ids) || page.turn !== turn || active !== st) continue;
          if (ids.length) sessions ||= manager(ctx.modules || process.mainModule?.require('module')._cache || {});
          const rows = JSON.stringify([ids.length && model ? await model.read(ids) : {}, activity(sessions, ids, Date.now())]);
          if (rows === page.rows || page.turn !== turn || active !== st) continue;
          await run(wc, `window.__VenclaveInbox?.update(...${rows});0`);
          if (page.turn === turn) page.rows = rows;
        } catch {}
      }
      if (active === st) st.poll = setTimeout(poll, 1000);
    };
    st.made = (_e, wc) => track(wc);
    st.leave = () => {
      clearTimeout(st.poll);
      model?.leave();
      app.removeListener('web-contents-created', st.made);
      for (const [wc, page] of st.pages) {
        if (wc.isDestroyed()) continue;
        wc.removeListener('dom-ready', page.ready);
        wc.removeListener('destroyed', page.gone);
        run(wc, 'window.__VenclaveInbox && window.__VenclaveInbox.leave();0').catch(() => {});
      }
    };
    active = st;
    app.on('web-contents-created', st.made);
    webContents.getAllWebContents().forEach(track);
    poll();
  },
  stop() {
    const st = active;
    active = null;
    if (st) st.leave();
  },
});
