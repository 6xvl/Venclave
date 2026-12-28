// Claude Code privacy switches survive a plugin restart and clean up only what they added.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const base = path.join(os.tmpdir(), 'venclave-privacytest-' + process.pid);
fs.rmSync(base, { recursive: true, force: true });
fs.mkdirSync(base, { recursive: true });
const settingsPath = path.join(base, 'settings.json');
const file = path.join(base, 'data', 'ClaudeCodePrivacy.state.json');
fs.writeFileSync(settingsPath, JSON.stringify({ env: { DISABLE_TELEMETRY: '0', USER: 'keep' }, model: 'x' }));
process.env.CLAUDE_CONFIG_DIR = base;
const pluginPath = path.join(__dirname, '..', 'plugins', 'ClaudeCodePrivacy', 'index.js');
const ctx = { gate: { dataDir: path.join(base, 'data') }, log() {} };
function load() { delete require.cache[require.resolve(pluginPath)]; return require(pluginPath); }
(async () => {
  const first = load();
  first.start(ctx);
  assert(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC === '1');
  // Simulate Claude restarting while the plugin is on: a new plugin instance sees only the state file.
  const second = load();
  second.start(ctx);
  second.stop(ctx);
  const after = JSON.parse(fs.readFileSync(settingsPath, 'utf8')).env;
  assert.equal(after.DISABLE_TELEMETRY, '0');
  assert.equal(after.USER, 'keep');
  assert.equal(after.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, undefined);
  assert.equal(after.CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY, undefined);
  assert.equal(fs.existsSync(file), false);
  console.log('ok   privacy switches clean up after restart');
  fs.rmSync(base, { recursive: true, force: true });
})().catch(e => { console.error('FAIL ' + e.message); process.exit(1); });
