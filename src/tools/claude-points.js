// node src/tools/claude-points.js <Claude package, resources or unpacked app folder>
const fs = require('node:fs'), path = require('node:path');
const app = path.resolve(__dirname, '../../plugins/_core/Claude/App');
const points = fs.readdirSync(app).filter(f => f.endsWith('.js')).flatMap(f => Object.values(require(path.join(app, f)))).filter(p => p?.texts);
const missing = new Set(points.flatMap(p => p.texts));
let files = 0;
function read(bytes) {
  files++;
  const text = bytes.toString();
  for (const word of missing) if (text.includes(word)) missing.delete(word);
}
function archive(bytes) {
  const start = 8 + bytes.readUInt32LE(4), header = JSON.parse(bytes.toString('utf8', 16, 16 + bytes.readUInt32LE(12)));
  function visit(entries) {
    for (const [name, entry] of Object.entries(entries)) {
      if (entry.files) visit(entry.files);
      else if (entry.offset != null && /\.[cm]?js$/.test(name)) {
        const from = start + Number(entry.offset);
        read(bytes.subarray(from, from + entry.size));
      }
    }
  }
  visit(header.files);
}
function scan(folder) {
  const names = fs.readdirSync(folder, { withFileTypes: true });
  for (const file of ['_app.asar', 'app.asar']) if (names.some(n => n.name === file && n.isFile())) return archive(fs.readFileSync(path.join(folder, file)));
  for (const entry of names) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory() && entry.name !== 'node_modules') scan(file);
    else if (entry.isFile() && /\.[cm]?js$/.test(entry.name)) read(fs.readFileSync(file));
  }
}
if (!process.argv[2]) throw Error('Give the path of a Claude folder.');
scan(process.argv[2]);
console.log(`${files} files, ${process.uptime().toFixed(2)} s. This proves text presence, not behavior.`);
for (const { point, texts } of points) {
  const absent = texts.filter(t => missing.has(t));
  console.log(point + ': ' + (absent.length ? 'missing ' + absent.join(', ') : 'present'));
}
if (missing.size) process.exitCode = 1;
