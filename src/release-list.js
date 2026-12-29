const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const git = (...args) => require('node:child_process').execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const file = path.join(__dirname, 'tools/released.json');
const version = fs.readFileSync(path.join(root, 'installer/update.go'), 'utf8').match(/const venclaveVersion = "([\d.]+)"/)[1];
function snapshot() {
  const files = {};
  for (const entry of git('ls-tree', '-rz', 'HEAD', 'plugins').split('\0').filter(Boolean)) {
    const match = /^100(?:644|755) blob ([a-f0-9]{40})\tplugins\/(.+)$/.exec(entry);
    if (!match || /private/i.test(entry)) throw Error('Unexpected plugin entry');
    files[match[2]] = match[1];
  }
  return { version, files };
}
if (require.main === module) fs.writeFileSync(file, JSON.stringify(snapshot(), null, 2) + '\n');
module.exports = { snapshot, file, git, version };
