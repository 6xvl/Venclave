'use strict';
const fs = require('fs');
const path = require('path');
const { definePlugin } = require('../_api');
const settings = require('./settings');

let active = null;

function stateFile(ctx) {
  return path.join(ctx.gate.dataDir, 'ClaudeCodePrivacy.state.json');
}

function readState(file, settingsPath) {
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (state && state.file === settingsPath && Array.isArray(state.added)) {
      return [...new Set(state.added.filter((name) => typeof name === 'string'))];
    }
  } catch (e) {}
  return [];
}

function writeState(file, settingsPath, added) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify({ file: settingsPath, added }, null, 2) + '\n', 'utf8');
  fs.renameSync(temp, file);
}

module.exports = definePlugin({
  name: 'ClaudeCodePrivacy',
  description: 'Opt-in Claude Code privacy switches: fills only missing settings.json values and never overwrites your existing ones. Turning it off removes only the values it added, including after a restart.',
  defaultEnabled: false,
  start(ctx) {
    if (active) return;
    const file = settings.settingsFile();
    const state = stateFile(ctx);
    try {
      const prior = readState(state, file);
      const added = settings.applyMissing(file);
      const all = [...new Set([...prior, ...added])];
      writeState(state, file, all);
      active = { file, state, added: all };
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
      try { fs.rmSync(state.state, { force: true }); } catch (e) {}
      ctx.log(`disabled; removed ${removed.length} value${removed.length === 1 ? '' : 's'}`);
    } catch (e) {
      ctx.log('restore skipped: ' + e.message);
    }
  },
  status() {
    return active ? { active: true, file: active.file, added: active.added } : { active: false };
  },
});
