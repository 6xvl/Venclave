// The sidebar slides open and shut. page.js does it in Claude's page.
const fs = require('fs');
const path = require('path');
const { definePlugin } = require('../_api');

let active = null;

module.exports = definePlugin({
  name: 'SmoothSidebar',
  description: 'The sidebar slides open and shut instead of jumping.',
  defaultEnabled: true,
  start(ctx) {
    const script = '(function(){' + fs.readFileSync(path.join(ctx.pluginDir, 'page.js'), 'utf8') + '\n})();0';
    const { app, webContents } = ctx.electron, pages = new Map();
    const run = (wc, code) => {
      let claude = false;
      try { claude = !wc.isDestroyed() && new URL(wc.getURL()).origin === 'https://claude.ai'; } catch (e) {}
      if (claude) wc.executeJavaScript(code, true).catch(e => console.error('[SmoothSidebar] ' + e.message));
    };
    const track = wc => {
      const page = { ready: () => run(wc, script), gone: () => pages.delete(wc) };
      pages.set(wc, page);
      wc.on('dom-ready', page.ready);
      wc.once('destroyed', page.gone);
      page.ready();
    };
    const made = (_e, wc) => track(wc);
    app.on('web-contents-created', made);
    webContents.getAllWebContents().forEach(track);
    active = () => {
      app.removeListener('web-contents-created', made);
      for (const [wc, page] of pages) {
        if (wc.isDestroyed()) continue;
        wc.removeListener('dom-ready', page.ready);
        wc.removeListener('destroyed', page.gone);
        run(wc, 'window.__VenclaveSmooth && window.__VenclaveSmooth.leave();0');
      }
    };
  },
  stop() {
    if (active) active();
    active = null;
  },
});
