// Claude's chats as an inbox: what waits for you on top, what is done put away, what can wait comes back by itself.
// page.js draws it in the sidebar; what was done with the chats is kept here, in %APPDATA%\Venclave\data.
const fs = require('fs');
const path = require('path');
const { windows, run, install } = require('../_core/Claude/App/pages');
const { definePlugin } = require('../_api');

const { manager } = require('../_core/Claude/App/chats');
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
    const st = { kept: await ctx.venclave.get('inbox') };
    const model = await models(ctx).catch(() => null);
    const script = '(function(){' + ['../_core/Claude/find.js', '../_core/Claude/Page/chatof.js', '../_core/Claude/Page/sidebar.js', '../_core/icons.js', 'rules.js', 'page.js'].map(f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8')).join('\n') + '\n})();0';
    const load = wc => run(wc, `window.__VenclaveInbox && window.__VenclaveInbox.load(${JSON.stringify(st.kept)});0`);
    // Waits in the page until there is something to keep, again and again. A new page begins a new wait.
    active = st;
    const { pages, stop } = windows(ctx, async (wc, signal, page) => {
      page.rows = undefined;
      await install(ctx, wc, model ? `${script};window.__VenclaveInbox?.modelAssets(${JSON.stringify(model.logos)});0` : script, signal);
      if (!signal.aborted) await load(wc);
      while (!signal.aborted) {
        const said = await run(wc, 'window.__VenclaveInbox ? window.__VenclaveInbox.next() : null');
        if (!said || signal.aborted) return;
        st.kept = clean(JSON.parse(said));
        // If it can't be written now, the next change writes everything again.
        try { await ctx.venclave.set('inbox', st.kept); } catch (e) { console.error('[Inbox] not saved: ' + e.message); }
        for (const other of pages.keys()) if (other !== wc) load(other).catch(() => {});
      }
    }, wc => run(wc, 'window.__VenclaveInbox && window.__VenclaveInbox.leave();0'));
    let sessions;
    const poll = async () => {
      for (const [wc, page] of pages) {
        if (active !== st) return;
        try {
          const turn = page.loop;
          const ids = await run(wc, 'window.__VenclaveInbox?.modelIds()');
          if (!Array.isArray(ids) || page.loop !== turn || active !== st) continue;
          if (ids.length) sessions ||= manager(require('../_core/Claude/App/modules')(ctx), ctx);
          const rows = JSON.stringify([ids.length && model ? await model.read(ids) : {}, activity(sessions, ids, Date.now())]);
          if (rows === page.rows || page.loop !== turn || active !== st) continue;
          await run(wc, `window.__VenclaveInbox?.update(...${rows});0`);
          if (page.loop === turn) page.rows = rows;
        } catch {}
      }
      if (active === st) st.poll = setTimeout(poll, 1000);
    };
    st.leave = () => { clearTimeout(st.poll); model?.leave(); stop(); };
    poll();
  },
  stop() {
    const st = active;
    active = null;
    if (st) st.leave();
  },
});
