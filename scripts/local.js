// Plugins that say `publish: false` stay on this PC: they are in no commit, no push and no installer.
//   node scripts/local.js          sets up this clone: git leaves them alone, and looks before each commit and push
//   node scripts/local.js list     their paths, one on a line
//   node scripts/local.js commit   for git: stops a commit that has one of them, or that fails tests/claudelayertest.js. `push` does so for what is pushed
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), MARK = '# Plugins with publish: false (scripts/local.js)';
const git = (...args) => execFileSync('git', ['-C', ROOT, '-c', 'core.quotePath=false', ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });

// Texts and comments, whichever begins first: 'image/*' begins no comment.
const PARTS = /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[\s\S]|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/.*/g;

// The flag as the host sees it: in plugin.json, or as a key in index.js, however that is written. Not what a comment says.
function isLocal(folder) {
  const files = fs.readdirSync(folder), read = f => fs.readFileSync(path.join(folder, f), 'utf8').replace(/^\uFEFF/, '');
  if (files.includes('plugin.json')) {
    let about;
    try { about = JSON.parse(read('plugin.json')); } catch (e) { throw new Error(`${path.join(folder, 'plugin.json')} can't be read: ${e.message}`); }
    if (about && about.publish === false) return true;
  }
  return files.filter(f => /^index\.[cm]?[jt]s$/.test(f)).some(f => /[{,]\s*(['"]?)publish\1\s*:\s*false\b/.test(read(f).replace(PARTS, p => /^\/[/*]/.test(p) ? ' ' : p)));
}

// The plugin with its page in docs and its test, which have its name.
function paths() {
  const found = [];
  for (const base of ['plugins', 'plugins/_core']) {
    for (const e of fs.readdirSync(path.join(ROOT, base), { withFileTypes: true })) {
      if (e.isDirectory() && isLocal(path.join(ROOT, base, e.name))) found.push(`${base}/${e.name}/`, `docs/${e.name.toUpperCase()}.md`, `tests/${e.name.toLowerCase()}test.js`);
    }
  }
  return found;
}

const inside = files => { const local = paths().map(p => p.toLowerCase()); return [...new Set(files)].filter(f => local.some(p => p.endsWith('/') ? f.toLowerCase().startsWith(p) : f.toLowerCase() === p)); };

function setUp() {
  const file = path.resolve(ROOT, git('rev-parse', '--git-path', 'info/exclude').trim());
  const own = (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '').split(MARK)[0].trimEnd();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [own, MARK, ...paths().map(p => '/' + p), ''].join('\n'));
  git('config', 'core.hooksPath', '.githooks');
}

function stop(files, how) {
  if (!files.length) return;
  console.error(`Stopped: these stay on this PC, because their plugin says publish: false.\n  ${files.join('\n  ')}\n${how}`);
  process.exitCode = 1;
}

const lines = text => text.split('\n').filter(Boolean);
const what = process.argv[2];
if (what === 'list') console.log(paths().join('\n'));
else if (what === 'commit') {
  stop(inside(lines(git('ls-files'))), 'Take them out with: git rm -r --cached <path>');
  const guard = path.join(ROOT, 'tests/claudelayertest.js');
  if (fs.existsSync(guard)) require(guard);   // no new place that touches Claude's app outside plugins/_core/Claude
}
else if (what === 'push') {
  // Git tells what is pushed: <name> <commit> <name there> <commit there>. Every commit counts that isn't there yet.
  const files = lines(fs.readFileSync(0, 'utf8')).map(l => l.split(' ')[1]).filter(c => !/^0+$/.test(c))
    .flatMap(c => [...lines(git('ls-tree', '-r', '--name-only', c)), ...lines(git('log', '-m', '--name-only', '--format=', c, '--not', '--remotes'))]);
  stop(inside(files), 'They are in a commit that is not pushed yet. Take them out of that commit first.');
} else { setUp(); console.log(paths().length ? 'stay on this PC:\n  ' + paths().join('\n  ') : 'every plugin is published'); }
