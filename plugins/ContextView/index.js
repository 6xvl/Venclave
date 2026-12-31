// Claude's Context popup in a few plain rows. count.js sorts the numbers, page.js draws them in Claude's page.
const fs = require('fs');
const path = require('path');
const { windows, run, install } = require('../_core/Claude/App/pages');
const { definePlugin } = require('../_api');

let active = null;

module.exports = definePlugin({
  name: 'ContextView',
  description: 'What fills a chat, in a few plain rows and counted fresh, in place of the long Context list.',
  defaultEnabled: true,
  start(ctx) {
    const script = '(function(){' + ['../_core/Claude/find.js', '../_core/Claude/Page/chatof.js', '../_core/Claude/Page/context.js', 'count.js', 'page.js'].map(f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8')).join('\n') + '\n})();0';
    active = windows(ctx, (wc, signal) => install(ctx, wc, script, signal), wc => run(wc, 'window.__VenclaveContext && window.__VenclaveContext.leave();0'),
      e => console.error('[ContextView] ' + e.message)).stop;
  },
  stop() {
    if (active) active();
    active = null;
  },
});
