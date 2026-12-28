const fs = require('fs');
const path = require('path');
const { definePlugin } = require('../_api');

let active = null;
const POLL_MS = 250;
const UNINSTALL = `(function(){ try { if (window.__ClaudePluginsV2 && window.__ClaudePluginsV2.uninstall) window.__ClaudePluginsV2.uninstall(); } catch (e) {} })()`;

function themesPlugin() {
  const host = globalThis.__claudePlugins;
  const entry = host && host.entries.get('Themes');
  if (!entry || !entry.started) throw new Error('Themes is not running');
  return entry.module;
}
function themesNow() { try { return themesPlugin().status(); } catch (e) { return { themes: [], fonts: [] }; } }

function isClaudePage(wc) {
  try { return !wc.isDestroyed() && /^https:\/\/claude\.ai\//.test(wc.getURL()); } catch (e) { return false; }
}

module.exports = definePlugin({
  name: 'PluginsV2',
  description: 'The Venclave entry in the sidebar, this list of plugins and the themes.',
  defaultEnabled: true,
  start(ctx) {
    if (active) return;
    const { app, webContents } = ctx.electron;
    const script = '(function () {' + ['mark.js', 'themes.js', 'ui.js'].map(f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8')).join('\n') + '\n})();';
    const st = { wcs: new Map(), onWcCreated: null, timer: null, busy: new Set() };

    const inject = wc => {
      if (!isClaudePage(wc)) return;
      try { const p = wc.executeJavaScript(script, true); if (p && p.catch) p.catch(() => {}); } catch (e) {}
    };

    const sendRender = (wc, list, err, answered) => {
      if (active !== st || wc.isDestroyed()) return;
      const payload = JSON.stringify({ plugins: list || [], ...themesNow(), error: err || null, answered: answered || null });
      const js = `(function(){ try { if (window.__ClaudePluginsV2 && window.__ClaudePluginsV2.render) window.__ClaudePluginsV2.render(${payload}); } catch (e) {} })()`;
      try { const p = wc.executeJavaScript(js, true); if (p && p.catch) p.catch(() => {}); } catch (e) {}
    };

    const handleCommand = async (wc, cmd) => {
      if (!cmd || !cmd.type) return;
      if (cmd.type === 'folder') { ctx.electron.shell.openPath(path.dirname(ctx.pluginDir)); return; }
      const host = globalThis.__claudePlugins;
      if (!host) { sendRender(wc, [], 'Plugin host not running.'); return; }
      let list = null;
      let err = null;
      try {
        if (cmd.type === 'themes') ctx.electron.shell.openPath(themesPlugin().folder());
        if (cmd.type === 'theme-save') {   // and it is put on, in the mode it was made for
          const id = themesPlugin().save(cmd.id, cmd.theme);
          await host.setSetting('Themes', cmd.mode === 'light' ? 'light' : 'dark', id);
        }
        if (cmd.type === 'set') {
          list = await host.setEnabled(cmd.name, !!cmd.enabled);
        } else if (cmd.type === 'setting') {
          await host.setSetting(cmd.name, cmd.key, cmd.value);
          list = host.status();
        } else if (cmd.type === 'reload') {
          await host.reload(cmd.name);
          list = host.status();
        } else {
          list = host.status();
        }
      } catch (e) {
        err = String(e && e.message ? e.message : e);
        try { list = host.status(); } catch (e2) {}
      }
      sendRender(wc, list, err, cmd.name);
    };

    const pollWc = wc => {
      if (active !== st || !isClaudePage(wc) || st.busy.has(wc)) return;
      st.busy.add(wc);
      const done = () => st.busy.delete(wc);
      try {
        const p = wc.executeJavaScript('window.__ClaudePluginsV2 ? window.__ClaudePluginsV2.poll() : null', true);
        if (!p || typeof p.then !== 'function') { done(); return; }
        p.then(cmd => {
          done();
          if (cmd) handleCommand(wc, cmd).catch(() => {});
        }, done);
      } catch (e) { done(); }
    };

    const track = wc => {
      if (!wc || st.wcs.has(wc)) return;
      const onLoad = () => { if (active === st) inject(wc); };
      for (const ev of ['dom-ready', 'did-finish-load', 'did-navigate-in-page']) wc.on(ev, onLoad);
      wc.once('destroyed', () => { st.wcs.delete(wc); st.busy.delete(wc); });
      st.wcs.set(wc, onLoad);
      inject(wc);
    };

    st.onWcCreated = (_e, wc) => { if (active === st) track(wc); };
    app.on('web-contents-created', st.onWcCreated);
    for (const wc of webContents.getAllWebContents()) track(wc);
    st.timer = setInterval(() => {
      if (active !== st) return;
      for (const wc of st.wcs.keys()) pollWc(wc);
    }, POLL_MS);
    if (st.timer.unref) st.timer.unref();
    active = st;
  },
  stop(ctx) {
    if (!active) return;
    const st = active;
    active = null;
    const { app, webContents } = ctx.electron;
    if (st.timer) clearInterval(st.timer);
    if (st.onWcCreated) app.removeListener('web-contents-created', st.onWcCreated);
    for (const [wc, onLoad] of st.wcs) {
      try { for (const ev of ['dom-ready', 'did-finish-load', 'did-navigate-in-page']) wc.removeListener(ev, onLoad); } catch (e) {}
      try { if (!wc.isDestroyed()) { const p = wc.executeJavaScript(UNINSTALL, true); if (p && p.catch) p.catch(() => {}); } } catch (e) {}
    }
    st.wcs.clear();
    st.busy.clear();
  },
  status() {
    return { pagesTracked: active ? active.wcs.size : 0, watching: !!active };
  },
});
