// The sidebar slides open and shut, and has Search and New on top and the rest at the bottom. page.js and tidy.js do it in
// Claude's page.
const fs = require('fs');
const path = require('path');
const { windows, run, install } = require('../_core/Claude/App/pages');
const { definePlugin } = require('../_api');

const PAGE = ['../_core/Claude/find.js', '../_core/Claude/Page/sidebar.js', '../_core/Claude/Page/settings.js', '../_core/Claude/Page/ring.js', '../PluginsV2/mark.js', 'tidy.js', 'page.js'];
let active = null;

module.exports = definePlugin({
  name: 'SmoothSidebar',
  description: 'The sidebar slides open and shut, with Search and New on top and settings, Venclave and usage at the bottom.',
  defaultEnabled: true,
  settings: { tidy: { type: 'switch', label: 'Search and New on top, settings, Venclave and usage at the bottom', default: true } },
  async start(ctx) {
    const me = active = { stop() {} }, tidy = await ctx.venclave.setting('tidy') !== false;
    if (active !== me) return;
    const script = '(function(){var TIDY=' + tidy + ';' + PAGE.map(f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8')).join('\n') + '\n})();0';
    me.stop = windows(ctx, (wc, signal) => install(ctx, wc, script, signal), wc => run(wc, 'window.__VenclaveSmooth && window.__VenclaveSmooth.leave();0'),
      e => console.error('[SmoothSidebar] ' + e.message)).stop;
  },
  stop() {
    if (active) active.stop();
    active = null;
  },
});
