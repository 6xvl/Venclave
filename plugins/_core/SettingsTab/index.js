// The Venclave entry in Claude's own settings. page.js puts it there. What it shows belongs to Updates, and what is pressed
// goes to Updates and the host, as from the plugin cards. Nothing is asked again and again: Updates tells of its changes, and
// the page's promise gives back what the person pressed.
const fs = require('fs');
const path = require('path');
const { windows, run: execute } = require('../Claude/App/pages');
const { listen, owned } = require('../Claude/report');
const { definePlugin } = require('../../_api');
const { watch } = require('../updating');

let active = null;

const run = (wc, code) => execute(wc, code).catch(() => null);

function updates() {
  const host = globalThis.__claudePlugins, entry = host && host.entries.get('Updates');
  return entry && entry.started ? entry.module : null;
}
// Updates can be stopping, when an update brings both: it tells its status once it runs again.
const now = () => { const u = updates(); try { return u && u.status(); } catch (e) { return null; } };
const show = status => `window.__VenclaveTab && window.__VenclaveTab.show(${JSON.stringify(status)});0`;

async function press(st, wc, said) {
  if (said.missing) {
    if (!st.missing) st.log('Claude\'s settings are built in another way now, so the Venclave entry is not there: ' + String(said.missing).slice(0, 80));
    st.missing = true;
    return;
  }
  try {
    const u = updates();
    if (['auto', 'install'].includes(said.set)) await globalThis.__claudePlugins.setSetting('Updates', said.set, said.value === true);
    else if (u && ['check', 'update'].includes(said.do)) await u[said.do]();
    else if (u && said.do === 'page') { const url = u.page(); if (url) st.open(url); }
  } catch (e) { st.log(e.message); }
  run(wc, show(now()));
}

module.exports = definePlugin({
  name: 'SettingsTab',
  description: 'The Venclave entry in Claude\'s own settings, with its version and updates.',
  defaultEnabled: true,
  start(ctx) {
    const { shell } = ctx.electron;
    const files = ['../../PluginsV2/mark.js', '../Claude/find.js', '../Claude/Page/settings.js', 'page.js'].map(f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8'));
    const st = active = { log: ctx.log, open: url => shell.openExternal(url), missing: false };
    const script = `(function () {${files.join('\n')}\n})();`;
    const { pages, stop } = windows(ctx, async (wc, signal) => {
      await run(wc, owned(ctx, script + show(now())));
      if (!signal.aborted) listen(ctx, code => signal.aborted ? undefined : execute(wc, code));
      while (!signal.aborted) {
        const said = await run(wc, 'window.__VenclaveTab ? window.__VenclaveTab.next() : null');
        if (!said) return;
        if (!signal.aborted) press(st, wc, said);
      }
    }, wc => run(wc, 'window.__VenclaveTab && window.__VenclaveTab.leave();0'));
    st.leave = stop;
    st.quiet = watch(status => { for (const wc of pages.keys()) run(wc, show(status)); });
  },
  stop() {
    const st = active;
    active = null;
    if (!st) return;
    st.quiet();
    st.leave();
  },
});
