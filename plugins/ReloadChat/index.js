// A button in every chat on this PC that starts its engine anew, with the same conversation: for new plugins, agents and
// settings that Claude Code reads only when it starts. A chat that is busy is reloaded when it is done.
const fs = require('fs');
const path = require('path');
const { definePlugin } = require('../_api');
const { listen: reports } = require('../_core/Claude/report');
const { manager, reload } = require('../_core/Claude/App/chats');

const CHAT = /^local_[\w-]{1,80}$/;
let active = null;

module.exports = definePlugin({
  name: 'ReloadChat',
  description: 'Adds a button that reloads one chat instead of the whole app. Waits until the chat is free.',
  defaultEnabled: true,
  start(ctx) {
    const st = active = { pages: new Map(), waits: new Map(), whys: new Map() };
    const text = f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8');
    const script = '(function(){' + ['../_core/Claude/find.js', '../_core/Claude/Page/chatof.js', '../_core/icons.js', '../_core/Claude/Page/titlebar.js', 'page.js'].map(text).join('\n') + '\n})();0';
    const { app, webContents } = ctx.electron;
    const claude = wc => { try { return !wc.isDestroyed() && new URL(wc.getURL()).origin === 'https://claude.ai'; } catch (e) { return false; } };
    const run = (wc, code) => claude(wc) ? Promise.resolve(wc.executeJavaScript(code, true)) : Promise.reject(new Error('no page'));
    const show = (id, state, why = '') => { for (const wc of st.pages.keys()) run(wc, `window.__VenclaveReload && window.__VenclaveReload.show(${JSON.stringify(id)},'${state}','${why}');0`).catch(() => {}); };

    const press = id => {
      if (st.waits.has(id)) { if (st.waits.get(id)()) { st.waits.delete(id); show(id, ''); } return; }
      const chats = manager(require('../_core/Claude/App/modules').required(ctx), ctx);
      if (!chats) { ctx.log('Claude keeps its chats in another way now'); return show(id, 'failed'); }
      show(id, 'waits');
      let over = false;
      const off = reload(chats, id, (error, how) => {
        over = true;
        st.waits.delete(id);
        ctx.log(error ? 'a chat was not reloaded: ' + error.message : 'a chat was reloaded' + (how === 'next' ? ', its engine starts with the next message' : ''));
        show(id, error ? 'failed' : 'done');
      }, why => { st.whys.set(id, why); show(id, 'waits', why); });
      if (!over) st.waits.set(id, off);
    };

    // Waits in the page for a press, again and again. A new page begins a new wait.
    const listen = async (wc, turn) => {
      while (active === st && st.pages.get(wc)?.turn === turn) {
        const id = await run(wc, 'window.__VenclaveReload ? window.__VenclaveReload.next() : null');
        if (!id || active !== st) return;
        if (CHAT.test(id)) press(id);
      }
    };
    const track = wc => {
      const page = { turn: 0 };
      page.ready = () => {
        if (active !== st || !claude(wc)) return;
        const turn = ++page.turn;
        run(wc, script).then(() => { reports(ctx, code => run(wc, code)); for (const id of st.waits.keys()) show(id, 'waits', st.whys.get(id)); return listen(wc, turn); }).catch(() => {});
      };
      page.gone = () => st.pages.delete(wc);
      st.pages.set(wc, page);
      wc.on('dom-ready', page.ready);
      wc.once('destroyed', page.gone);
      page.ready();
    };
    const made = (_e, wc) => track(wc);
    st.leave = () => {
      app.removeListener('web-contents-created', made);
      for (const off of st.waits.values()) off();
      for (const [wc, page] of st.pages) {
        if (wc.isDestroyed()) continue;
        wc.removeListener('dom-ready', page.ready);
        wc.removeListener('destroyed', page.gone);
        run(wc, 'window.__VenclaveReload && window.__VenclaveReload.leave();0').catch(() => {});
      }
    };
    app.on('web-contents-created', made);
    webContents.getAllWebContents().forEach(track);
  },
  stop() { const st = active; active = null; if (st) st.leave(); },
});
