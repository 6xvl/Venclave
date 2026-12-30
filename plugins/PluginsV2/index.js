const fs = require('fs');
const path = require('path');
const { definePlugin } = require('../_api');

const actions = require('../_core/plugin-actions');
const { title } = require('../_core/titles');

let active = null;
const POLL_MS = 250;
const UNINSTALL = `(function(){ try { if (window.__ClaudePluginsV2 && window.__ClaudePluginsV2.uninstall) window.__ClaudePluginsV2.uninstall(); } catch (e) {} })()`;

const themesPlugin = () => actions.running(globalThis.__claudePlugins, 'Themes');
function themesNow() { try { return themesPlugin().status(); } catch (e) { return { themes: [], fonts: [] }; } }

// Null while it is off or starting.
function providersTab() {
  const host = globalThis.__claudePlugins, entry = host && host.entries.get('Providers');
  return entry && entry.started && typeof entry.module.tab === 'function' && entry.module.tab() || null;
}

const updatesPlugin = () => actions.running(globalThis.__claudePlugins, 'Updates');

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
    const { electron, chrome, node } = process.versions, versions = { claude: app.getVersion?.(), electron, chromium: chrome, node };
    const script = '(function () {' + ['mark.js', '../_core/icons.js', '../_core/stage.js', '../_core/sprites.js', 'look/scene.js', 'look/icons.js', 'themes.js', 'providers.js', 'voice.js', 'ui.js'].map(f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8')).join('\n') + '\n})();';
    const st = { wcs: new Map(), onWcCreated: null, timer: null, busy: new Set(), told: new Map(), toldProviders: new Map() };

    const inject = wc => {
      if (!isClaudePage(wc)) return;
      st.told.delete(wc);
      st.toldProviders.delete(wc);
      try { const p = wc.executeJavaScript(script, true); if (p && p.catch) p.catch(() => {}); } catch (e) {}
    };

    const sendRender = (wc, list, err, answered) => {
      if (active !== st || wc.isDestroyed()) return;
      const payload = JSON.stringify({ versions, plugins: (list || []).map(p => ({ ...p, title: title(p.name) })), ...themesNow(), error: err || globalThis.__claudePlugins?.message || null, answered: answered || null });
      const js = `(function(){ try { if (window.__ClaudePluginsV2 && window.__ClaudePluginsV2.render) window.__ClaudePluginsV2.render(${payload}); } catch (e) {} })()`;
      try { const p = wc.executeJavaScript(js, true); if (p && p.catch) p.catch(() => {}); } catch (e) {}
    };

    // Each page hears once about every change in what Updates knows. While Updates is loaded anew the pages keep the last.
    const tellUpdates = () => {
      let now;
      try { now = updatesPlugin().status(); } catch (e) { return; }
      const js = `(function(){ try { window.__ClaudePluginsV2.updates(${JSON.stringify(now)}); return true; } catch (e) { return false; } })()`;
      for (const wc of st.wcs.keys()) {
        if (st.told.get(wc) === now.rev || !isClaudePage(wc)) continue;
        st.told.set(wc, now.rev);
        const again = () => { if (st.told.get(wc) === now.rev) st.told.delete(wc); };
        try { wc.executeJavaScript(js, true).then(ok => { if (!ok) again(); }, again); } catch (e) { again(); }
      }
    };

    // The Providers tab hears of every change, and at once of what came of a command.
    const tellProviders = (wc, answer) => {
      const tab = providersTab(), rev = tab ? tab.rev() : 'off';
      if (active !== st || !isClaudePage(wc) || (!answer && st.toldProviders.get(wc) === rev)) return;
      st.toldProviders.set(wc, rev);
      const now = tab ? tab.status() : { off: true }, again = () => { st.toldProviders.delete(wc); };
      const js = `(function(){ try { window.__ClaudePluginsV2.providers(${JSON.stringify(now)}, ${JSON.stringify(answer || null)}); return true; } catch (e) { return false; } })()`;
      try { wc.executeJavaScript(js, true).then(ok => { if (!ok) again(); }, again); } catch (e) { again(); }
    };

    const handleCommand = async (wc, cmd) => {
      if (!cmd || !cmd.type) return;
      if (cmd.type === 'voice') {
        const entry = globalThis.__claudePlugins?.entries.get('Providers');
        const api = entry?.started && entry.module.voices?.();
        let answer = { what: cmd.what, id: cmd.id };
        try {
          if (!api) answer.off = true;
          else if (cmd.what === 'list') {}
          else if (cmd.what === 'look') answer.found = await api.look();
          else if (cmd.what === 'voices') answer.voices = await api.voices(cmd.id);
          else if (cmd.what === 'choose') api.choose(cmd.id, cmd.voice, cmd.speed);
          else if (cmd.what === 'remove') api.remove(cmd.id);
          else if (cmd.what === 'change') await api.change(cmd.id, cmd.value);
          else if (cmd.what === 'add') {
            const base = String(cmd.value?.name || cmd.value?.kind || 'voice').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-+$/g, '').slice(0, 22).replace(/-$/, '') || 'voice';
            const saved = api.list().services;
            let id = base; for (let i = 2; saved.some(s => s.id === id); i++) id = `${base}-${i}`;
            await api.add(id, cmd.value);
          }
        } catch { answer.error = 'That voice setting could not be saved. Check its details and try again.'; }
        if (isClaudePage(wc)) await wc.executeJavaScript(`window.__ClaudePluginsV2?.voice(${JSON.stringify(api ? api.list() : null)},${JSON.stringify(answer)});0`);
        return;
      }
      if (cmd.type === 'provider') {   // it can have a key in it, so it goes nowhere else
        const { type, n, ...rest } = cmd, tab = providersTab();
        tellProviders(wc, { n, ...(tab ? await tab.run(rest) : { ok: false, error: 'Providers is not running.' }) });
        return;
      }
      if (cmd.type === 'refresh') { st.toldProviders.delete(wc); tellProviders(wc); }
      if (cmd.type === 'github') { ctx.electron.shell.openExternal('https://github.com/6xvl/Venclave'); return; }
      if (cmd.type === 'folder') { ctx.electron.shell.openPath(path.dirname(ctx.pluginDir)); return; }
      const host = globalThis.__claudePlugins;
      if (!host) { sendRender(wc, [], 'Plugin host not running.'); return; }
      let list = null;
      let err = null;
      try {
        if (cmd.type === 'themes') ctx.electron.shell.openPath(themesPlugin().folder());
        if (cmd.type === 'theme-save') {   // and it is put on, in the mode it was made for
          const id = themesPlugin().save(cmd.id, cmd.theme);
          await actions.theme(host, id, cmd.mode === 'light' ? 'light' : 'dark');
        }
        if (cmd.type === 'updates') {
          const updates = updatesPlugin();
          if (cmd.what === 'page') { const url = updates.page(); if (url) ctx.electron.shell.openExternal(url); }
          else if (['check', 'update', 'finish'].includes(cmd.what)) await updates[cmd.what]();
          return;
        }
        if (cmd.type === 'restore') list = await host.restore(cmd.name);
        else if (cmd.type === 'set') {
          if (cmd.enabled && !host._catalog().has(cmd.name)) await updatesPlugin().accept(cmd.name);
          list = await host.setEnabled(cmd.name, !!cmd.enabled);
        } else if (cmd.type === 'setting') {
          if (cmd.name === 'Themes' && ['light', 'dark'].includes(cmd.key)) await actions.theme(host, cmd.value, cmd.key);
          else await actions.setting(host, cmd.name, cmd.key, cmd.value);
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
      wc.once('destroyed', () => { st.wcs.delete(wc); st.busy.delete(wc); st.told.delete(wc); st.toldProviders.delete(wc); });
      st.wcs.set(wc, onLoad);
      inject(wc);
    };

    st.onWcCreated = (_e, wc) => { if (active === st) track(wc); };
    app.on('web-contents-created', st.onWcCreated);
    for (const wc of webContents.getAllWebContents()) track(wc);
    st.timer = setInterval(() => {
      if (active !== st) return;
      for (const wc of st.wcs.keys()) { pollWc(wc); tellProviders(wc); }
      tellUpdates();
    }, POLL_MS);
    if (st.timer.unref) st.timer.unref();
    active = st;
    st.unwatch = actions.watch(() => {
      const list = globalThis.__claudePlugins?.status();
      for (const wc of st.wcs.keys()) if (isClaudePage(wc)) sendRender(wc, list);
    });
  },
  stop(ctx) {
    if (!active) return;
    const st = active;
    active = null;
    st.unwatch();
    const { app, webContents } = ctx.electron;
    if (st.timer) clearInterval(st.timer);
    if (st.onWcCreated) app.removeListener('web-contents-created', st.onWcCreated);
    for (const [wc, onLoad] of st.wcs) {
      try { for (const ev of ['dom-ready', 'did-finish-load', 'did-navigate-in-page']) wc.removeListener(ev, onLoad); } catch (e) {}
      try { if (!wc.isDestroyed()) { const p = wc.executeJavaScript(UNINSTALL, true); if (p && p.catch) p.catch(() => {}); } } catch (e) {}
    }
    st.wcs.clear();
    st.busy.clear();
    st.told.clear();
    st.toldProviders.clear();
  },
  status() {
    return { pagesTracked: active ? active.wcs.size : 0, watching: !!active };
  },
});
