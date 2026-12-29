const { snapshot, git, file, version } = require('../src/release-list');
const assert = require('node:assert/strict');
const list = snapshot();
const paths = git('ls-tree', '-rz', '--name-only', 'HEAD', 'plugins').split('\0').filter(Boolean);
assert(paths.length > 0);
assert.deepEqual(Object.keys(list.files), paths.map(p => p.slice(8)));
if (require('../plugins/_core/Updates/rules').newer(version, '0.2.0')) {
  const saved = JSON.parse(require('node:fs').readFileSync(file));
  assert.equal(saved.version, version, 'Run node src/release-list.js in the release PR');
  assert.deepEqual(saved.files, list.files, 'The list is older than the plugins: run node src/release-list.js again');
}
