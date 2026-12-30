const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { bots } = require('../core/bots');
const fake = require('./fake');
async function check(dir) {
  let options, message;
  const setup = fake((opts, prompt) => { options = opts; message = prompt; return 'A first answer'; });
  const api = bots({ dir, ...setup });
  api.add({ name: 'Scout', job: 'Look' });
  api.run('scout');
  while (api.list()[0].state === 'working') await new Promise(setImmediate);
  assert.equal(api.list()[0].result, 'A first answer');
  assert.equal(api.list()[0].thread[0].input, 32);
  assert.equal(options.permissionMode, 'dontAsk');
  assert.equal((await options.canUseTool('Bash', {})).behavior, 'deny');
  assert(!fs.existsSync(path.join(dir, 'scout.chat.json')));
  api.run('scout', { followUp: true, job: 'More' });
  while (api.list()[0].state === 'working') await new Promise(setImmediate);
  assert.match(message, /A first answer/);
  const pending = [];
  const parallel = fake(opts => new Promise(resolve => pending.push({ opts, resolve })));
  const spawn = parallel.modules['app/index.chunk-b.js'].exports, original = spawn.s;
  const other = bots({ dir: path.join(dir, 'parallel'), ...parallel });
  const root = path.join(dir, 'approved');
  fs.mkdirSync(root);
  for (const name of ['one', 'two']) {
    other.add({ name, job: 'Look' });
    other.run(name, { folders: [root] });
  }
  await new Promise(setImmediate);
  assert.equal(pending.length, 2);
  fs.renameSync(root, root + '-old'); fs.mkdirSync(root);
  const input = { file_path: path.join(root, 'note.txt') };
  fs.writeFileSync(input.file_path, 'replacement');
  assert.equal((await pending[0].opts.canUseTool('Read', input)).behavior, 'deny');
  for (const job of pending) { job.resolve('Done'); await new Promise(setImmediate); }
  assert.equal(spawn.s, original);
  other.stop();
  api.remove('scout'); assert(!fs.existsSync(path.join(dir, 'scout'))); api.stop();
}
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bots-engine-'));
check(dir).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
