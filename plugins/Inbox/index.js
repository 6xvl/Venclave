// Claude's chats as an inbox: what waits for you on top, what is done put away, what can wait comes back by itself.
// page.js draws it in the sidebar; what was done with the chats is kept here, in %APPDATA%\Venclave\data.
const fs = require('fs');
const path = require('path');
const { definePlugin } = require('../_api');

const KEEP = 90 * 24 * 60 * 60 * 1000;   // a chat that is gone this long is forgotten; page.js marks the others every day
let active = null;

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
    const script = '(function(){' + ['rules.js', 'page.js'].map(f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8')).join('\n') + '\n})();0';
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
        run(wc, script).then(() => load(wc)).then(() => listen(wc, turn)).catch(() => {});
      };
      page.gone = () => st.pages.delete(wc);
      st.pages.set(wc, page);
      wc.on('dom-ready', page.ready);
      wc.once('destroyed', page.gone);
      page.ready();
    };
    st.made = (_e, wc) => track(wc);
    st.leave = () => {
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
  },
  stop() {
    const st = active;
    active = null;
    if (st) st.leave();
  },
});
