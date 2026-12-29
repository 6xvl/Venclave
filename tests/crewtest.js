// A new chat gets the skill and may name its helpers while Crews are on, and nothing is left of it when it is off.
const assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), childProcess = require('child_process');
const plugin = require('../plugins/Bots').plugin(), momus = require('../plugins/MomusLite'), at = name => path.join(__dirname, '../plugins', name);
const NAMES = 'CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS', real = childProcess.spawn, started = [], fake = childProcess.spawn = (file, args, options) => { started.push({ args, env: options.env }); };
process.mainModule ??= module;
const userDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'crews-'));
const ctx = (name, crews) => ({ userDir, venclave: { setting: key => key === 'crews' ? crews : undefined }, pluginDir: at(name), modules: {}, electron: { MessageChannelMain: class { constructor() { this.port1 = new (class Port { postMessage() {} close() {} })(); this.port2 = this.port1; } } } });
const open = (file = 'C:/x/claude-code/1/claude.exe') => { childProcess.spawn(file, ['--output-format', 'stream-json'], { env: { PATH: 'p' } }); return started.pop(); };
async function test() { try {
  await plugin.start(ctx('Bots'));
  assert(!(NAMES in open().env));
  plugin.stop();
  await plugin.start(ctx('Bots', true));
  const { args, env } = open(), folder = args[args.indexOf('--plugin-dir') + 1];
  assert.equal(env[NAMES], '1'); assert.equal(env.PATH, 'p');
  assert.match(fs.readFileSync(path.join(folder, 'skills/team/SKILL.md'), 'utf8'), /^---\r?\nname: crew\r?\n/);
  assert(!(NAMES in open('C:/x/other.exe').env), 'other programs are left alone');
  momus.start(ctx('MomusLite')); const both = open(); assert.equal(both.args.filter(a => a === '--plugin-dir').length, 2); assert.equal(both.env[NAMES], '1');
  plugin.stop(); assert(!(NAMES in open().env), 'off for new chats, also under another plugin'); momus.stop();
  assert.equal(open().args.length, 2);
  await plugin.start(ctx('Bots', false));
  assert(!(NAMES in open().env));
  console.log('crew ok');
} finally { plugin.stop(); momus.stop(); childProcess.spawn = real; fs.rmSync(userDir, { recursive: true, force: true }); } }
test().catch(err => { console.error(err); process.exitCode = 1; });
