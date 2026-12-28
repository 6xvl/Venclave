// What a list of files on GitHub means for this PC. Nothing here touches a file or the network.
// Files are Maps from the path in small letters, since Windows takes a.js and A.js for the same file:
//   on GitHub  { to, from, sha, size }     on this PC  { to, sha, lf }, lf being the hash with LF line ends, sha null for a link
const { safe } = require('./shapes');

const BIGGEST = 8 << 20, MOST = 2000, ALL = 64 << 20;
const key = to => to.toLowerCase();

// Where the installer puts a file of the project, under %APPDATA%\Venclave.
function place(from) {
  if (from === 'docs/PLUGINS.md') return 'plugins/README.md';
  if (/^src\/(tools\/|hook\/|door\.js$)/.test(from)) return from.slice(4);
  if (from.startsWith('examples/')) return 'plugins/_examples/' + from.slice(9);
  return from.startsWith('plugins/') ? from : null;
}

// What is updated, or left alone, as one: a plugin's folder, or one of these three.
function unit(to) {
  if (/^((tools|hook)\/|door\.js$)/i.test(to)) return 'runtime';
  if (/^plugins\/(readme\.md$|_examples\/)/i.test(to)) return 'guide';
  return key((/^plugins\/(_core\/)?[^/_][^/]*(?=\/)/i.exec(to) || ['shared'])[0]);
}
const isPlugin = u => /^plugins\/[^/_]/.test(u);
const pluginName = to => (/^plugins\/(?:_core\/)?([^/_][^/]*)\//i.exec(to) || [])[1];   // as the host calls it

function units(files) {
  const out = new Map();
  for (const f of files.values()) if (f.sha !== null) { const u = unit(f.to); if (!out.has(u)) out.set(u, []); out.get(u).push(f); }
  return out;
}

// GitHub's list of files, in its shape. One odd entry refuses all of it.
function readTree(answer) {
  const files = new Map(), folders = new Map();
  let total = 0, stub = null;
  for (const e of answer.tree) {
    if (e.path === 'installer/asar_index.js') stub = e.sha;
    const to = place(e.path);
    if (!to) continue;
    if (!safe(to)) throw new Error('GitHub has a file with an odd name: ' + JSON.stringify(e.path).slice(0, 100));
    if (e.type === 'tree' && e.mode === '040000') { if (/^plugins\/[^/_][^/]*$/.test(to)) folders.set(key(to), { name: to.slice(8), tree: e.sha }); continue; }
    if (e.type !== 'blob' || !/^100(644|755)$/.test(e.mode)) throw new Error('GitHub has a link instead of a file: ' + e.path);
    if (!Number.isInteger(e.size) || e.size < 0 || e.size > BIGGEST || (total += e.size) > ALL || files.size >= MOST) throw new Error('GitHub has more or bigger files than Venclave can have');
    if (files.has(key(to))) throw new Error('GitHub has a file twice: ' + e.path);
    files.set(key(to), { to, from: e.path, sha: e.sha, size: e.size });
  }
  if (!folders.has('plugins/pluginsv2')) throw new Error('what GitHub has does not look like Venclave');
  return { files, folders, stub };
}

const same = (here, there) => !!here && !!there && (here.sha === there.sha || here.lf === there.sha);
// Whether a link of the user's stands where one of these files is, or above it. Behind a link nothing was read.
function linked(local, files) {
  const links = [...local].filter(([, f]) => f.sha === null).map(([k]) => k);
  return files.some(f => links.some(l => (key(f.to) + '/').startsWith(l + '/')));
}
const came = (known, f) => (known[key(f.to)] || []).some(sha => sha === f.sha || sha === f.lf);   // from GitHub, unchanged since

// Plugins come and go with the list on main. waiting: { unit: { tree } } downloaded and never turned on. had: units that
// were here once, so one that is gone was thrown away by the user.
function listPlan({ main, local, known, waiting = {}, had = [] }) {
  const here = units(local), plan = { add: [], withdraw: [], remove: [], kept: {}, had: [] };
  for (const [u, { tree }] of main.folders) {
    const files = here.get(u);
    if (files && !files.some(f => known[key(f.to)] || same(f, main.files.get(key(f.to))))) plan.kept[u] = 'own';
    if (files || had.includes(u) || linked(local, [{ to: u }])) plan.had.push(u);
    else if (!waiting[u] || waiting[u].tree !== tree) plan.add.push(u);
  }
  for (const u of Object.keys(waiting)) if (here.has(u) || !main.folders.has(u)) plan.withdraw.push(u);
  for (const [u, files] of here) {
    if (!isPlugin(u) || main.folders.has(u) || !files.some(f => known[key(f.to)])) continue;
    if (files.every(f => came(known, f))) plan.remove.push(u); else plan.kept[u] = 'gone';
  }
  return plan;
}

// A release brings what is here up to date. fresh: { unit: version }, plugins that came from main after that release.
function releasePlan({ target, version, local, known, fresh = {} }) {
  const there = units(target), here = units(local), plan = { put: [], drop: [], kept: {} };
  for (const u of new Set([...there.keys(), ...here.keys()])) {
    const files = here.get(u) || [], want = there.get(u) || [];
    if (linked(local, want)) { plan.kept[u] = 'link'; continue; }
    if ((isPlugin(u) || u === 'guide') && !(there.has(u) && files.length)) continue;
    if (fresh[u] && !newer(version, fresh[u])) continue;
    const put = want.filter(f => !same(local.get(key(f.to)), f));
    const drop = files.filter(f => !target.has(key(f.to)) && came(known, f));
    if (!put.length && !drop.length) continue;
    // A file GitHub never had is the user's own, and in nobody's way.
    const changed = files.some(f => (target.has(key(f.to)) || known[key(f.to)]) && !same(f, target.get(key(f.to))) && !came(known, f));
    if (changed) { plan.kept[u] = 'changed'; continue; }
    plan.put.push(...put.map(f => ({ ...f, had: local.has(key(f.to)) })));
    plan.drop.push(...drop.map(f => ({ to: f.to })));
  }
  // New plugins can need the new shared files, and those the new runtime. Where the first stays old, the others do too.
  const holds = plan.kept.runtime ? u => u !== 'runtime' && u !== 'guide' : plan.kept.shared ? u => u.startsWith('plugins/') : () => false;
  for (const f of [...plan.put, ...plan.drop]) if (holds(unit(f.to))) plan.kept[unit(f.to)] = 'held';
  for (const what of ['put', 'drop']) plan[what] = plan[what].filter(f => !holds(unit(f.to)));
  return plan;
}

function numbers(v) { const m = /^v?(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/.exec(v || ''); return m && m.slice(1).map(Number); }
function newer(a, b) {
  const x = numbers(a), y = numbers(b) || [0, 0, 0], i = x ? x.findIndex((n, k) => n !== y[k]) : -1;
  return i >= 0 && x[i] > y[i];
}

// Where the newest release on GitHub stands to what is here: 'newer', 'same' or 'older'. After a newer one was taken off GitHub
// it can be what is here without the record saying so.
function standing(tag, version, learned) {
  const withdrawn = learned.some(t => newer(t, tag));
  if (newer(tag, version)) return version || !withdrawn ? 'newer' : 'older';
  return tag === version && !withdrawn ? 'same' : 'older';
}

module.exports = { BIGGEST, key, unit, units, isPlugin, pluginName, readTree, same, came, listPlan, releasePlan, numbers, newer, standing };
