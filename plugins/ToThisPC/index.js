// A button on cloud chats that continues them on this PC. page.js draws it, fetch.js brings the chat, and Claude opens it
// through its own link. The chat in the cloud stays as it is.
const fs = require('fs');
const path = require('path');
const { definePlugin } = require('../_api');
const { listen: reports } = require('../_core/Claude/report');
const { bring, claudeCode, Refused } = require('./fetch');

const CLOUD = /^(session|cse)_[A-Za-z0-9_]{1,80}$/;
let active = null, moving = false;

module.exports = definePlugin({
  name: 'ToThisPC',
  description: 'Adds a button to cloud chats that continues them on this PC, with the whole conversation.',
  defaultEnabled: true,
  start(ctx) {
    const st = active = { pages: new Map() };
    const script = '(function(){' + ['../_core/Claude/find.js', '../_core/Claude/Page/chatof.js', '../_core/Claude/Page/titlebar.js', 'page.js'].map(f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8')).join('\n') + '\n})();0';
    const { app, webContents, dialog, shell, BrowserWindow } = ctx.electron;
    const claude = wc => { try { return !wc.isDestroyed() && new URL(wc.getURL()).origin === 'https://claude.ai'; } catch (e) { return false; } };
    const run = (wc, code) => claude(wc) ? Promise.resolve(wc.executeJavaScript(code, true)) : Promise.reject(new Error('no page'));
    const over = (wc, show, options) => {
      const window = (!wc.isDestroyed() && BrowserWindow.fromWebContents(wc)) || BrowserWindow.getFocusedWindow();
      return window ? show.call(dialog, window, options) : show.call(dialog, options);
    };

    const move = async (wc, chat) => {
      const picked = await over(wc, dialog.showOpenDialog, {
        title: 'Pick the project folder of this chat (nothing in it is changed)', buttonLabel: 'Continue here',
        defaultPath: (await ctx.venclave.get('folder')) || undefined, properties: ['openDirectory'],
      });
      const folder = picked.filePaths[0];
      if (picked.canceled || !folder || active !== st) return;
      const got = await bring({ command: claudeCode(app.getPath('userData')), chat, folder });
      await ctx.venclave.set('folder', folder);
      await shell.openExternal('claude://resume?session=' + got.chat);
      ctx.log('a cloud chat continues on this PC, on branch ' + got.branch);
      if (!got.code) await box(wc, 'info', 'The conversation is here, but no code came with it', 'The cloud has not pushed a branch for this chat. It continues in a fresh copy of the project, as last committed on this PC.');
    };
    const box = (wc, type, message, detail) => over(wc, dialog.showMessageBox, { type, title: 'Continue on this PC', message, detail });
    // One at a time: two folder dialogs look the same. It is finished even if the plugin is turned off meanwhile.
    const answer = async (wc, chat) => {
      try {
        if (moving) throw new Refused('Another chat is being moved. Try again when that is done.');
        moving = true;
        try { await move(wc, chat); } finally { moving = false; }
      } catch (e) {
        ctx.log('a cloud chat was not brought here: ' + e.message.split('\n')[0]);
        await box(wc, 'warning', 'The chat was not moved to this PC', e instanceof Refused ? e.message : 'Something went wrong: ' + e.message).catch(() => {});
      }
      run(wc, `window.__VenclaveToThisPC && window.__VenclaveToThisPC.done(${JSON.stringify(chat)});0`).catch(() => {});
    };
    // Waits in the page for a press, again and again. A new page begins a new wait.
    const listen = async (wc, turn) => {
      while (active === st && st.pages.get(wc)?.turn === turn) {
        const chat = await run(wc, 'window.__VenclaveToThisPC ? window.__VenclaveToThisPC.next() : null');
        if (!chat || active !== st) return;
        if (CLOUD.test(chat)) answer(wc, chat);
      }
    };
    const track = wc => {
      const page = { turn: 0 };
      page.ready = () => {
        if (active !== st || !claude(wc)) return;
        const turn = ++page.turn;
        run(wc, script).then(() => { reports(ctx, code => run(wc, code)); return listen(wc, turn); }).catch(() => {});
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
      for (const [wc, page] of st.pages) {
        if (wc.isDestroyed()) continue;
        wc.removeListener('dom-ready', page.ready);
        wc.removeListener('destroyed', page.gone);
        run(wc, 'window.__VenclaveToThisPC && window.__VenclaveToThisPC.leave();0').catch(() => {});
      }
    };
    app.on('web-contents-created', made);
    webContents.getAllWebContents().forEach(track);
  },
  stop() {
    const st = active;
    active = null;
    if (st) st.leave();
  },
});
