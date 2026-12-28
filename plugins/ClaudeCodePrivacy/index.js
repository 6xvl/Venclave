'use strict';
const { definePlugin } = require('../_api');
const settings = require('./settings');

let active = null;

module.exports = definePlugin({
  name: 'ClaudeCodePrivacy',
  description: 'Opt-in Claude Code privacy switches: fills only missing settings.json values and never overwrites your existing ones. Turning it off removes only the values it added.',
  defaultEnabled: false,
  start(ctx) {
    if (active) return;
    const file = settings.settingsFile();
    try {
      const added = settings.applyMissing(file);
      active = { file, added };
      ctx.log(`enabled; ${added.length ? 'added ' + added.join(', ') : 'no missing values'}`);
    } catch (e) {
      ctx.log('not applied: ' + e.message);
    }
  },
  stop(ctx) {
    if (!active) return;
    const state = active;
    active = null;
    try {
      const removed = settings.removeAdded(state.file, state.added);
      ctx.log(`disabled; removed ${removed.length} value${removed.length === 1 ? '' : 's'}`);
    } catch (e) {
      ctx.log('restore skipped: ' + e.message);
    }
  },
  status() {
    return active ? { active: true, file: active.file, added: active.added } : { active: false };
  },
});
