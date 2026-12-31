// The sidebar slides open and shut. page.js does it in Claude's page.
const fs = require('fs');
const path = require('path');
const { windows, run, install } = require('../_core/Claude/App/pages');
const { definePlugin } = require('../_api');

let active = null;

module.exports = definePlugin({
  name: 'SmoothSidebar',
  description: 'The sidebar slides open and shut instead of jumping.',
  defaultEnabled: true,
  start(ctx) {
    const script = '(function(){' + ['../_core/Claude/find.js', '../_core/Claude/Page/sidebar.js', 'page.js'].map(f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8')).join('\n') + '\n})();0';
    active = windows(ctx, (wc, signal) => install(ctx, wc, script, signal), wc => run(wc, 'window.__VenclaveSmooth && window.__VenclaveSmooth.leave();0'),
      e => console.error('[SmoothSidebar] ' + e.message)).stop;
  },
  stop() {
    if (active) active();
    active = null;
  },
});
