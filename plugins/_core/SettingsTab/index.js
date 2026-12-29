// The Venclave entry in Claude's own settings. page.js puts it there. What it shows belongs to Updates, and what is pressed
// goes to Updates and the host, as from the plugin cards. Nothing is asked again and again: Updates tells of its changes, and
// the page's promise gives back what the person pressed.
const fs = require('fs');
const path = require('path');
const { definePlugin } = require('../../_api');
const { watch } = require('../updating');

let active = null;

const claude = wc => { try { return !wc.isDestroyed() && new URL(wc.getURL()).origin === 'https://claude.ai'; } catch (e) { return false; } };
async function run(wc, code) { try { return claude(wc) ? await wc.executeJavaScript(code, true) : null; } catch (e) { return null; } }

function updates() {
  const host = globalThis.__claudePlugins, entry = host && host.entries.get('Updates');
  return entry && entry.started ? entry.module : null;
}
// Updates can be stopping, when an update brings both: it tells its status once it runs again.
const now = () => { const u = updates(); try { return u && u.status(); } catch (e) { return null; } };
const telling = () => {
  const entry = globalThis.__claudePlugins?.entries.get('Introduce');
  return entry?.started ? (entry.gate?.settings.get('tell') ?? null) : null;
};
const show = status => `window.__VenclaveTab && window.__VenclaveTab.show(${JSON.stringify(status)},${JSON.stringify(telling())});0`;

async function press(st, wc, said) {
  if (said.missing) {
    if (!st.missing) st.log('Claude\'s settings are built in another way now, so the Venclave entry is not there: ' + String(said.missing).slice(0, 80));
    st.missing = true;
    return;
  }
  try {
    const u = updates();
    if (['auto', 'install'].includes(said.set)) await globalThis.__claudePlugins.setSetting('Updates', said.set, said.value === true);
    else if (said.set === 'tell') {
      await globalThis.__claudePlugins.setSetting('Introduce', 'tell', said.value === true);
      for (const page of st.pages.keys()) run(page, show(now()));
      return;
    } else if (u && ['check', 'update'].includes(said.do)) await u[said.do]();
    else if (u && said.do === 'page') { const url = u.page(); if (url) st.open(url); }
  } catch (e) { st.log(e.message); }
  run(wc, show(now()));
}

module.exports = definePlugin({
  name: 'SettingsTab',
  description: 'The Venclave entry in Claude\'s own settings, with its version and updates.',
  defaultEnabled: true,
  start(ctx) {
    const { app, webContents, shell } = ctx.electron;
    const files = ['../../PluginsV2/mark.js', 'page.js'].map(f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8'));
    const st = active = { app, pages: new Map(), log: ctx.log, open: url => shell.openExternal(url), missing: false };
    const script = `(function () {${files.join('\n')}\n})();`;
    const listen = async (wc, page) => {
      const turn = ++page.turn;
      await run(wc, script + show(now()));
      while (active === st && page.turn === turn) {
        const said = await run(wc, 'window.__VenclaveTab ? window.__VenclaveTab.next() : null');
        if (!said) return;
        if (active === st) press(st, wc, said);
      }
    };
    const track = wc => {
      if (st.pages.has(wc)) return;
      const page = { turn: 0 };
      page.on = { 'dom-ready': () => { if (claude(wc)) listen(wc, page); }, destroyed: () => st.pages.delete(wc) };
      for (const [event, fn] of Object.entries(page.on)) wc.on(event, fn);
      st.pages.set(wc, page);
      page.on['dom-ready']();
    };
    st.made = (_e, wc) => track(wc);
    app.on('web-contents-created', st.made);
    webContents.getAllWebContents().forEach(track);
    st.quiet = watch(status => { for (const wc of st.pages.keys()) run(wc, show(status)); });
  },
  stop() {
    const st = active;
    active = null;
    if (!st) return;
    st.quiet();
    st.app.removeListener('web-contents-created', st.made);
    for (const [wc, { on }] of st.pages) {
      for (const [event, fn] of Object.entries(on)) try { wc.removeListener(event, fn); } catch (e) {}
      run(wc, 'window.__VenclaveTab && window.__VenclaveTab.leave();0');
    }
  },
});
