const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { open, hash } = require('../src/tools/released');
const home = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'released-'));
const root = path.join(home, 'Venclave'), dir = path.join(root, 'plugins');
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); };
const put = (name, text) => write(path.join(dir, name), text);
const good = 'module.exports = { name: "Good" };\n';
const bad = 'globalThis.unknownRan = true;';
const list = { 'Good/index.js': hash(Buffer.from(good)), '_core/common.js': hash(Buffer.from('1')), '_core/Updates/index.js': hash(Buffer.from(good)),
  '_core/_voices/v.js': hash(Buffer.from('1')), '_core/Claude/Page/bar.js': hash(Buffer.from('1')), '_core/Themes/index.js': hash(Buffer.from(good)), '_core/Themes/themes/a.json': hash(Buffer.from('1')) };
(async () => {
  process.env.APPDATA = home;
  global.fetch = async () => { throw Error('offline'); };
  put('Good/index.js', good.replace('\n', '\r\n'));
  put('_core/common.js', '1');
  put('_core/Updates/index.js', good); put('_core/Themes/index.js', good);
  for (const f of ['_core/_voices/v.js', '_core/Claude/Page/bar.js', '_core/Themes/themes/a.json']) put(f, '1');
  put('Other/index.js', bad);
  put('CustomPrompt/custom_system_prompt.txt', 'mine');
  write(path.join(root, 'config.json'), '{"version":"0.2.0"}');
  fs.cpSync(path.join(__dirname, '../src/tools'), path.join(root, 'tools'), { recursive: true });
  write(path.join(root, 'tools/released.json'), JSON.stringify({ version: '0.2.0', files: list }));
  await new Function('require', '__venclaveRoot', fs.readFileSync(path.join(root, 'tools/plugin-host.js'), 'utf8'))(require, root);
  const host = globalThis.__claudePlugins;
  put('_core/Notices/queue.js', 'globalThis.refused = true; module.exports = { show() {}, drop() {} };');
  const voice = require('../plugins/_core/voice-failure');
  voice.show({ name: 'Local', problem: { code: 'off' } });
  voice.drop('test');
  assert.throws(() => require('../src/tools/languages/calls').notice.run({}, {}, 1), /Notices unavailable/);
  assert.equal(globalThis.refused, undefined);
  fs.rmSync(path.join(dir, '_core/Notices'), { recursive: true });
  assert.equal(host.status('Other').blocked, true);
  assert.equal(globalThis.unknownRan, undefined);
  assert.equal(fs.readFileSync(path.join(host.message.split(' saved in ')[1], 'custom_system_prompt.txt'), 'utf8'), 'mine');
  assert(host._catalog().has('Good'));
  put('Good/index.js', bad);
  host.list();
  assert.equal(globalThis.unknownRan, undefined);
  await new Promise(resolve => setTimeout(resolve, host.watchMs + 150));
  clearInterval(host._watchTimer);
  assert(host.status('Good').blocked);
  await assert.rejects(host.restore('Good'), /offline/);
  assert.equal(fs.readFileSync(path.join(dir, 'Good/index.js'), 'utf8'), bad);
  const r = open(root, list);
  put('Good/index.js', good);
  put('Good/extra', ''); r.scan(); assert(r.blocked.has('Good'));
  fs.unlinkSync(path.join(dir, 'Good/extra'));
  fs.unlinkSync(path.join(dir, 'Good/index.js')); r.scan(); assert(r.blocked.has('Good'));
  fs.renameSync(path.join(dir, 'Good'), path.join(dir, 'good'));
  r.scan(); assert(r.blocked.has('Good') && r.blocked.has('good'));
  fs.symlinkSync(path.join(dir, 'Other'), path.join(dir, 'Link'), 'junction');
  r.scan(); assert(r.blocked.has('Link'));
  put('_core/common.js', '2'); assert.equal(r.scan(), false);
  global.fetch = async () => new Response('1');
  await r.restore('_core/common.js'); assert(r.scan());
  // A folder in _core without an index is shared too: changed, with a file more, or gone, nothing that could load it runs.
  for (const [key, file] of [['_core/_voices', 'v.js'], ['_core/Claude', 'Page/bar.js']]) {
    put(`${key}/${file}`, '2'); assert.equal(r.scan(), false, key + ' changed'); assert(r.blocked.has(key));
    put(`${key}/${file}`, '1'); assert(r.scan());
    put(`${key}/more.js`, '1'); assert.equal(r.scan(), false, key + ' has a file more'); fs.unlinkSync(path.join(dir, key, 'more.js'));
    fs.renameSync(path.join(dir, key), path.join(home, 'away')); assert.equal(r.scan(), false, key + ' gone'); fs.renameSync(path.join(home, 'away'), path.join(dir, key));
    assert(r.scan() && !r.blocked.has(key));
  }
  // Plugins, a theme and what the user added stop only themselves, as ever.
  assert(r.blocked.has('Other'));
  put('_core/Themes/themes/a.json', '2'); assert(r.scan()); assert(r.blocked.has('_core/Themes'));
  put('_core/Themes/themes/a.json', '1'); assert(r.scan()); assert(!r.blocked.has('_core/Themes'));
  for (const code of ['EBUSY', 'EPERM', 'ENOSPC']) {
    put('CustomPrompt/custom_system_prompt.txt', code);
    const rename = fs.renameSync;
    fs.renameSync = () => { throw Object.assign(Error(code), { code }); };
    try {
      const session = open(root, list);
      assert(session.scan()); assert(session.blocked.has('CustomPrompt'));
      assert(!session.blocked.has('_core/common.js'));
      assert.equal(fs.readFileSync(path.join(dir, 'CustomPrompt/custom_system_prompt.txt'), 'utf8'), code);
    } finally { fs.renameSync = rename; }
    const next = open(root, list); assert(next.scan()); assert(!next.blocked.has('CustomPrompt'));
    assert.equal(fs.readFileSync(path.join(next.message.split(' saved in ')[1], 'custom_system_prompt.txt'), 'utf8'), code);
  }
  const config = path.join(root, 'developer.json');
  write(config, '{'); assert(open(root, list).message.includes('released'));
  write(config, JSON.stringify({ source: path.join(home, 'absent') })); assert(!open(root, list).developer);
  write(config, JSON.stringify({ source: root })); assert.equal(open(root).developer, root);
  fs.unlinkSync(config); assert(!open(root, list).developer);
  // The list that lies beside the host: refused without the updater in it, and not doubted because of files it doesn't know.
  const bundled = require(path.join(root, 'tools/released')), saved = files => write(path.join(root, 'tools/released.json'), JSON.stringify({ version: '0.2.0', files }));
  put('_core/common.js', '1');
  // A plugin that is new in this release and was never installed is offered, not repaired. One that lost a file is damaged.
  {
    const sha = Object.values(list)[0], more = open(root, { ...list, 'Fresh/index.js': sha, 'Fresh/page.js': sha, '_core/Gone/index.js': sha });
    more.scan(); assert(!more.blocked.has('Fresh'), 'not here is not damaged'); assert(more.known('Fresh')); assert(more.blocked.has('_core/Gone'));
    put('Fresh/index.js', bad); more.scan(); assert.equal(more.blocked.get('Fresh'), 'Changed on this PC');
    fs.rmSync(path.join(dir, 'Fresh'), { recursive: true });
  }
  const { '_core/Updates/index.js': updater, ...without } = list;
  saved(without);
  const lame = bundled.open(root); assert.match(lame.message, /paused/); lame.scan();
  assert(fs.existsSync(path.join(dir, '_core/Updates/index.js')), 'the updater stays');
  saved(list);
  for (let i = 0; i < 150; i++) put(`_core/Extra/${i}.js`, bad);
  const strict = bundled.open(root); strict.scan();
  assert(!/paused/.test(strict.message || ''), strict.message);
  assert(strict.blocked.has('_core/Extra')); assert(!strict.blocked.has('_core/Updates'));
  console.log('releasedtest passed');
})().finally(() => fs.rmSync(home, { recursive: true, force: true }));
