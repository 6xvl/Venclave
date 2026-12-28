// The files that tell Claude how to start its PDF add-on. They are pointed here, and get their own text back in the end.
const fs = require('fs');
const path = require('path');

const PACKAGE = '@modelcontextprotocol/server-pdf';

function folders(dir, depth) {
  let all = [];
  try { all = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(dir, d.name)); } catch (e) {}
  return depth > 1 ? all.flatMap(d => folders(d, depth - 1)) : all;
}
// Claude keeps add-ons from the account in both.
function files(home, local) {
  const data = folders(path.join(local, 'Claude-Data'), 1).map(d => path.join(d, 'rpm'));
  return [...folders(path.join(home, '.claude', 'plugins', 'synced'), 2), ...data.flatMap(d => folders(d, 3))].map(d => path.join(d, '.mcp.json')).filter(f => fs.existsSync(f));
}
function write(file, text) {
  const next = file + '.venclave';
  fs.writeFileSync(next, text);
  try { fs.renameSync(next, file); } catch (e) { fs.rmSync(next, { force: true }); throw e; }
}
const isPdf = s => !!s && Array.isArray(s.args) && s.args.some(a => String(a).startsWith(PACKAGE));
const isOurs = (s, entry) => !!s && !!s.headers && s.headers.Authorization === entry.headers.Authorization;

// Changes one entry of a file and nothing else in it. `change` gives the new entry, or nothing to leave it.
function edit(file, change, log) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    let text = null;
    for (const [name, s] of Object.entries(data.mcpServers || {})) {
      const next = change(name, s);
      if (next) { data.mcpServers[name] = next; text = JSON.stringify(data, null, 2); }
    }
    if (text) write(file, text);
  } catch (e) { if (e.code !== 'ENOENT') log(file + ': ' + e.message); }
}
// `kept`: file -> name -> the entry Claude had there. Returns whether something was added to it.
function point(all, kept, entry, log) {
  let more = false;
  for (const file of all) edit(file, (name, s) => {
    if (isPdf(s)) { kept[file] = { ...kept[file], [name]: s }; more = true; return entry; }
    return isOurs(s, entry) && s.url !== entry.url ? entry : null;
  }, log);
  return more;
}
function restore(all, kept, entry, log) {
  for (const file of all) edit(file, (name, s) => isOurs(s, entry) ? kept[file]?.[name] || { command: 'npx', args: ['-y', PACKAGE, '--stdio'] } : null, log);
}
// The copy npx has already, started without npx, which would stay in memory as well.
function program(local, node) {
  let best = null;
  for (const dir of folders(path.join(local, 'npm-cache', '_npx'), 1)) {
    const at = path.join(dir, 'node_modules', PACKAGE, 'dist', 'index.js');
    try { const t = fs.statSync(at).mtimeMs; if (!best || t > best.t) best = { t, at }; } catch (e) {}
  }
  // `version` changes when another one is there, which can have other tools.
  return best ? { run: [node, [best.at, '--stdio']], version: best.at + ' ' + best.t } : { run: ['cmd.exe', ['/d', '/s', '/c', 'npx -y ' + PACKAGE + ' --stdio']], version: 'npx ' + process.pid };
}
module.exports = { files, point, restore, program };
