// What the updater knows, in updates\state.json, and the folders beside it. st is the running updater, see index.js.
const fs = require('fs');
const path = require('path');
const shapes = require('./shapes');
const rules = require('./rules');
const { scan } = require('./files');

const EMPTY = () => ({ known: {}, learned: [], releases: {}, latest: null, main: {}, waiting: {}, had: [], fresh: {}, listKept: {}, releaseKept: {}, version: '', tried: '', checked: 0 });
const file = st => path.join(st.dir, 'state.json');

// What is missing or doesn't fit is no record. It is looked up again, and what does fit stays: such as which plugins were deleted.
function load(st) {
  st.state = EMPTY();
  try {
    const saved = JSON.parse(fs.readFileSync(file(st), 'utf8'));
    Object.assign(st.state, shapes.fitting(saved));
    shapes.check('state', saved);
  } catch (e) { if (e.code !== 'ENOENT') { Object.assign(st.state, { learned: [], main: {} }); st.log(e.message); } }
  const s = st.state;
  for (const [u, w] of Object.entries(s.waiting)) if (!fs.existsSync(path.join(st.dir, 'new', w.name))) { delete s.waiting[u]; s.main = {}; }
}
function save(st) {
  fs.mkdirSync(st.dir, { recursive: true });
  fs.writeFileSync(file(st) + '.tmp', JSON.stringify(st.state));
  fs.renameSync(file(st) + '.tmp', file(st));
}

function learn(st, k, sha) { const all = st.state.known[k] || (st.state.known[k] = []); if (!all.includes(sha)) all.push(sha); }

const backup = (st, what) => path.join(st.dir, 'backup', new Date().toISOString().slice(0, 23).replace(/\D/g, '') + ' ' + what);
function move(from, to) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); }

// Empties one of the updater's own folders. With a file in it that didn't come from GitHub all of it goes to the backup.
// under: where its files belong in Venclave.
async function clear(st, dir, under = '') {
  if (!fs.existsSync(dir)) return;
  const known = st.state.known, there = await scan(dir, await fs.promises.readdir(dir), k => !!known[rules.key(under) + k]);
  if ([...there.values()].every(f => rules.came(known, { ...f, to: under + f.to }))) await fs.promises.rm(dir, { recursive: true, force: true });
  else move(dir, backup(st, path.basename(dir)));
}

module.exports = { load, save, learn, backup, move, clear };
