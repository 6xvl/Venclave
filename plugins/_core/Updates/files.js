// Reading and writing files a piece at a time, so that Claude's window never waits for it.
const fs = require('fs');
const path = require('path');
const { BIGGEST, key } = require('./rules');
const github = require('./github');
const hash = require('./hash');

const PLACES = ['tools', 'hook', 'door.js', 'plugins'];

// The files under these places of root. Only those GitHub has, or had, are read; a file of the user's own is just there.
async function scan(root, places, ours) {
  const found = new Map();
  const look = async to => {
    const file = path.join(root, to);
    let is;
    try { is = await fs.promises.lstat(file); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    if (is.isDirectory()) {
      if (path.basename(to) !== '__pycache__') for (const name of (await fs.promises.readdir(file)).sort()) await look(to + '/' + name);
    } else found.set(key(to), { to, ...(is.isFile() ? ours(key(to)) && is.size <= BIGGEST ? hash(await fs.promises.readFile(file)) : { sha: '', lf: '' } : { sha: null, lf: null }) });
  };
  for (const p of places) await look(p);
  return found;
}

// It is on the disk when this returns, also if the power fails right after.
async function write(file, data) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const f = await fs.promises.open(file, 'w');
  try { await f.writeFile(data); await f.sync(); } finally { await f.close(); }
}

// What is on this PC of the files GitHub has now or had once.
const local = (st, files) => scan(st.root, PLACES, k => !!st.state.known[k] || files.has(k));

async function download(st, commit, files, to) {
  const left = [...files];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let f; (f = left.shift());) await write(to(f), await github.file(st.stop.signal, commit, f));
  }));
}

module.exports = { scan, local, download };
