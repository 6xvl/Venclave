// Search and New on top of Claude's sidebar; settings, Venclave and usage at the bottom. page.js does it in Claude's page.
const fs = require('fs'), path = require('path');
const { windows, run, install } = require('../_core/Claude/App/pages');
const { definePlugin } = require('../_api');

let active = null;

module.exports = definePlugin({
  name: 'TidySidebar',
  description: 'Search and New on top, settings, Venclave and usage at the bottom, and nothing else around your chats.',
  defaultEnabled: true,
  start(ctx) {
    const script = '(function(){' + ['../_core/Claude/find.js', '../_core/Claude/Page/sidebar.js', '../_core/Claude/Page/settings.js', '../PluginsV2/mark.js', 'page.js'].map(f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8')).join('\n') + '\n})();0';
    active = windows(ctx, (wc, signal) => install(ctx, wc, script, signal), wc => run(wc, 'window.__VenclaveTidy && window.__VenclaveTidy.leave();0'),
      e => ctx.log('not tidied: ' + e.message)).stop;
  },
  stop() { active?.(); active = null; },
});
