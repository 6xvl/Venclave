const path = require('path');
const { definePlugin } = require('../_api');
const { engines, starters } = require('../_core/engines');

let undo = null;
module.exports = definePlugin({
  name: 'MomusLite',
  // Claude Code reads the skill from `addon`, so nothing is written to the user's own skills.
  start(ctx) {
    const modules = ctx.modules || process.mainModule.require('module')._cache;
    undo = engines(starters(ctx.electron, modules), () => null, null, path.join(ctx.pluginDir, 'addon'));
  },
  stop() { undo?.(); undo = null; },
});
