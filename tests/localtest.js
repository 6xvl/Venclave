// What says publish: false gets into no commit and no push: on a small repository of its own, with a real git.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict'), { spawnSync } = require('child_process');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'venclave-local-')), repo = path.join(work, 'repo');
const run = (cmd, ...args) => { const r = spawnSync(cmd, args, { cwd: repo, encoding: 'utf8' }); return { ok: r.status === 0, text: r.stdout + r.stderr }; };
const git = (...a) => run('git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a), local = (...a) => run(process.execPath, 'scripts/local.js', ...a);
const put = (file, text) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text); };
try {
  fs.mkdirSync(repo); spawnSync('git', ['init', '-q', '--bare', path.join(work, 'far.git')]); git('init', '-q', '-b', 'main'); git('remote', 'add', 'origin', path.join(work, 'far.git'));
  for (const f of ['scripts/local.js', '.githooks/pre-commit', '.githooks/pre-push']) put(f, fs.readFileSync(path.join(__dirname, '..', f)));
  put('plugins/_core/Base/index.js', "x({\n  name: 'Base',\n});"); put('plugins/Open/index.js', "x({\n  name: 'Open',\n  publish: true,\n  // publish: false would keep it here\n});");
  put('plugins/Mine/index.js', "x({\n  name: 'Mine',\n  publish: false,\n});"); put('plugins/Moon/plugin.json', '{\n  "name": "Moon",\n  "publish": false\n}'); put('plugins/Moon/index.lua', '');
  put('plugins/MineToo/index.js', 'x({ name: 1 })'); put('docs/MINE.md', 'x'); put('tests/minetest.js', 'x');
  // However it is written. A plugin.json that can't be read stops everything instead of being passed over.
  const says = (file, text) => { put('plugins/Zed/' + file, text); const r = local('list'); fs.rmSync(path.join(repo, 'plugins/Zed'), { recursive: true }); return r.ok ? /plugins\/Zed\//.test(r.text) : 'stops'; };
  for (const [file, text] of [['plugin.json', '{"name":"Zed","publish":false}'], ['index.js', "x({ name: 'Zed', publish: false })"], ['index.js', "x({ 'publish' : false })"], ['index.ts', 'x({\n  // note\n  publish: false })'], ['index.js', "x({ accept: 'image/*',\n  publish: false,\n});\n/** doc */"], ['index.js', 'x({ a: "it\\\"s /* ", b: `// ${1} /*`, publish: false }) /* x */'], ['index.js', "x({ a: /'/, publish: false,\n b: 'image/*' }) /* x */"], ['index.js', "x({ // it's\n publish: false }) // it's"], ['index.js', "x({ site: 'https://a.b', publish: false })"]]) assert.equal(says(file, text), true, text);
  for (const [file, text] of [['plugin.json', '{"name":"publish: false"}'], ['index.js', 'x({ publish: true })'], ['index.js', 'x({ a: 1, // publish: false\n })'], ['index.js', 'x({ /* a,\n publish: false */ })'], ['index.js', 'x({ republish: false })']]) assert.equal(says(file, text), false, text);
  assert.equal(says('plugin.json', '{"publish": false'), 'stops');

  assert(local().ok); assert(local().ok);   // twice is as once
  assert.deepEqual(local('list').text.trim().split('\n'), ['plugins/Mine/', 'docs/MINE.md', 'tests/minetest.js', 'plugins/Moon/', 'docs/MOON.md', 'tests/moontest.js']);

  git('add', '-A'); assert.equal(git('ls-files').text.trim(), ['.githooks/pre-commit', '.githooks/pre-push', 'plugins/MineToo/index.js', 'plugins/Open/index.js', 'plugins/_core/Base/index.js', 'scripts/local.js'].join('\n'));
  assert(git('commit', '-qm', 'one').ok); assert(git('push', '-q', 'origin', 'main').ok);

  // By force: the commit is stopped. Past that check: the push is, also when a later commit took it out again.
  git('add', '-f', 'plugins/Mine/index.js'); const no = git('commit', '-qm', 'two'); assert(!no.ok); assert.match(no.text, /plugins\/Mine\/index\.js/);
  git('commit', '-q', '--no-verify', '-m', 'two'); assert(!git('push', '-q', 'origin', 'main').ok);
  git('rm', '-q', '--cached', 'plugins/Mine/index.js'); assert(git('commit', '-qm', 'three').ok); assert(!git('push', '-q', 'origin', 'main').ok);
  git('reset', '-q', '--soft', 'HEAD~2'); put('new.txt', 'x'); git('add', 'new.txt'); assert(git('commit', '-qm', 'four').ok); const yes = git('push', '-q', 'origin', 'main'); assert(yes.ok, yes.text);
  console.log('local ok');
} finally { fs.rmSync(work, { recursive: true, force: true }); }
