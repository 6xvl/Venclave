// A new chat gets the skill while MomusLite is on, and nothing is left of it when it is off.
const assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), childProcess = require('child_process');
const plugin = require('../plugins/MomusLite'), pluginDir = path.join(__dirname, '../plugins/MomusLite');
const real = childProcess.spawn, started = [], fake = childProcess.spawn = (file, args) => { started.push(args); };
process.mainModule ??= module;
const ctx = { pluginDir, modules: {}, electron: { MessageChannelMain: class { constructor() { this.port1 = new (class Port { postMessage() {} close() {} })(); this.port2 = this.port1; } } } };
const open = file => { childProcess.spawn(file, ['--output-format', 'stream-json'], { env: {} }); return started.pop(); };
try {
  plugin.start(ctx);
  const args = open('C:/x/claude-code/1/claude.exe'), folder = args[args.indexOf('--plugin-dir') + 1];
  assert.match(fs.readFileSync(path.join(folder, 'skills/momus-lite/SKILL.md'), 'utf8'), /^---\r?\nname: momus-lite\r?\n/);
  assert(fs.existsSync(path.join(folder, '.claude-plugin/plugin.json')));
  assert(!open('C:/x/other.exe').includes('--plugin-dir'), 'other programs are left alone');
  plugin.stop();
  assert.equal(childProcess.spawn, fake);
  console.log('momus ok');
} finally { childProcess.spawn = real; }
