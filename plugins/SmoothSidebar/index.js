// The sidebar slides open and shut. page.js does it in Claude's page.
const fs = require('fs');
const path = require('path');
const { windows, run } = require('../_core/Claude/App/pages');
const { definePlugin } = require('../_api');

let active = null;

module.exports = definePlugin({
  name: 'SmoothSidebar',
  description: 'The sidebar slides open and shut instead of jumping.',
  defaultEnabled: true,
  start(ctx) {
    const script = '(function(){' + fs.readFileSync(path.join(ctx.pluginDir, 'page.js'), 'utf8') + '\n})();0';
    active = windows(ctx, wc => run(wc, script), wc => run(wc, 'window.__VenclaveSmooth && window.__VenclaveSmooth.leave();0'),
      e => console.error('[SmoothSidebar] ' + e.message)).stop;
  },
  stop() {
    if (active) active();
    active = null;
  },
});
