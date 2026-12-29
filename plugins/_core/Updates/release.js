// The newest release: finds it, says whether there is something to update, and installs it.
const fs = require('fs');
const path = require('path');
const rules = require('./rules');
const swap = require('./swap');
const github = require('./github');
const record = require('./record');
const hash = require('./hash');
const { local, download } = require('./files');

const STUB = 'installer/asar_index.js';

function manifest(tag, files) {
    const entries = files.filter(f => f.from.startsWith('plugins/')).map(f => [f.from.slice(8), f.sha]);
    entries.sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    return Buffer.from(JSON.stringify({ version: tag.replace(/^v/, ''), files: Object.fromEntries(entries) }, null, 2) + '\n');
}

async function look(st) {
  const s = st.state, signal = st.stop.signal, now = await github.releases(signal, s.releases.etag);
  if (now) s.releases = now;
  const tags = s.releases.tags || [];
  if (!tags.length) s.latest = null;   // all of them were taken off GitHub
  const learn = (tag, tree) => {
    for (const [k, f] of tree.files) record.learn(st, k, f.sha);
    if (tree.stub) record.learn(st, STUB, tree.stub);
    if (!s.learned.includes(tag)) s.learned.push(tag);
    record.save(st);
  };
  if (tags[0] && (!s.latest || s.latest.tag !== tags[0])) {
    const { sha } = await github.commit(signal, tags[0]), tree = await github.tree(signal, sha);
    s.latest = { tag: tags[0], commit: sha, files: [...tree.files.values()], stub: tree.stub };
    learn(tags[0], tree);
  }
  // Every release there was, once, to tell its files from the user's.
  const host = globalThis.__claudePlugins;
  if (host.needsReleaseList && s.latest) {
    const version = rules.newer(s.version, st.installed) ? s.version : st.installed;
    const tag = version ? 'v' + version.replace(/^v/, '') : s.latest.tag;
    const files = tag === s.latest.tag ? s.latest.files : [...(await github.tree(signal, tag)).files.values()];
    const target = path.join(st.root, 'tools', 'released.json');
    await fs.promises.writeFile(target + '.next', manifest(tag, files));
    await fs.promises.rename(target + '.next', target);
    host.needsReleaseList = false;
  }
  for (const tag of tags) if (!s.learned.includes(tag)) learn(tag, await github.tree(signal, tag));
}

async function makePlan(st) {
  const s = st.state, target = new Map(s.latest.files.map(f => [rules.key(f.to), f]));
  return rules.releasePlan({ target, version: s.latest.tag, local: await local(st, target), known: s.known, fresh: s.fresh });
}

// The part of Venclave inside Claude's app only comes with the installer. One that no release had is somebody's own.
async function stubIsOld(st) {
  let here;
  try { here = hash(await fs.promises.readFile(path.join(process.resourcesPath, 'app.asar', 'index.js'))); } catch (e) { return false; }
  const { known, latest } = st.state, f = { to: STUB, ...here };
  return !!latest.stub && rules.came(known, f) && !rules.same(f, { sha: latest.stub });
}

// Sets st.offer and returns the plan behind it. Nothing is offered while an update waits for the next start, and after one that
// is done only a newer one.
async function offer(st, done) {
  const s = st.state;
  st.offer = null;
  if (!s.latest || done && !rules.newer(s.latest.tag, done.version) || swap.unfinished(st.root)) return null;
  const { tag } = s.latest, step = rules.standing(tag, s.version, s.learned);
  if (step === 'older') return null;
  const plan = await makePlan(st), installer = await stubIsOld(st);
  // Old files under a version that was installed: its update was taken back at the start. Missing ones are the user's doing.
  const files = step === 'newer' ? plan.put.length + plan.drop.length > 0 : plan.put.some(f => f.had);
  if (files || installer) st.offer = { version: tag.replace(/^v/, ''), files, installer, kept: Object.keys(plan.kept).length };
  if (!files) Object.assign(s, { version: tag, releaseKept: plan.kept });
  return plan;
}

// Whether the offer may be installed without asking: each release once. One that did not work, was taken back at a start or
// has files that somebody set back is asked about.
function mayAlone(st) {
  const s = st.state;
  return !!st.offer && st.offer.files && s.tried !== s.latest.tag && rules.standing(s.latest.tag, s.version, s.learned) === 'newer';
}

// In pieces of about 10 ms, so that Claude's window goes on meanwhile.
async function paced(steps) {
  let from = performance.now();
  for (const _ of steps) if (performance.now() - from > 10) { await new Promise(r => setTimeout(r, 0)); from = performance.now(); }
}

// Returns what is to be told, or null when there was nothing to do. `may` is asked last, right before anything changes.
async function install(st, done, may = () => true) {
  const s = st.state, stage = path.join(st.dir, 'stage'), plan = await offer(st, done);
  if (swap.unfinished(st.root)) throw new Error('An update is waiting for the next start of Claude.');
  if (!st.offer || !st.offer.files) return null;
  await record.clear(st, stage);
  const list = plan.put.find(f => f.to === 'tools/released.json');
  if (list) {
    // Rebuild the bundled first-start list from the tag, not the files on this PC.
    const data = manifest(s.latest.tag, s.latest.files);
    if (hash(data).sha !== list.sha) throw Error('The release list does not match its tag');
    await fs.promises.mkdir(path.join(stage, 'tools'), { recursive: true });
    await fs.promises.writeFile(path.join(stage, list.to), data);
  }
  await download(st, s.latest.commit, plan.put.filter(f => f !== list), f => path.join(stage, f.to));
  if (JSON.stringify(await makePlan(st)) !== JSON.stringify(plan)) throw new Error('Files changed in the meantime.');
  st.stop.signal.throwIfAborted();
  if (!await may()) return null;
  s.tried = s.latest.tag;   // written down first: Claude can be closed in the middle
  record.save(st);

  const groups = rules.units([...plan.put.map(f => ({ to: f.to, put: true, had: f.had })), ...plan.drop]);
  if (list) {
    // Activate the new list and all its files together at restart.
    groups.set("runtime", [...groups.values()].flat());
    for (const key of groups.keys()) if (key !== "runtime") groups.delete(key);
  }
  const atStart = groups.get('runtime') || [];   // what runs already would find its other half changed
  groups.delete('runtime');
  const live = [...groups].sort(([a], [b]) => (b === 'shared') - (a === 'shared')), steps = live.flatMap(([, g]) => g);
  const job = { root: st.root, backup: record.backup(st, s.latest.tag) }, host = globalThis.__claudePlugins;
  try {
    swap.guard(job, [...steps, ...atStart]);
    for (const [u, group] of live) {
      const go = async () => {
        await paced(swap.forward(job, group));
        for (const { to } of group) delete require.cache[path.join(st.root, to)];
      };
      // The host starts a plugin anew when its files change, but not before this lets go of it. Its reload of the updater
      // waits for the updater itself, see stop.
      const name = rules.pluginName(group[0].to);
      if (name && name !== 'Updates') await host._alone(name, go); else await go();
    }
    // What is in place now is the user's again: only the rest is left to the next start.
    if (atStart.length) swap.guard(job, atStart); else await paced(swap.forward(job, [swap.hostStep]));
  } catch (e) {
    await paced(swap.back(job, [...steps, swap.hostStep]));
    throw e;
  }
  const told = { version: st.offer.version, restart: atStart.length > 0, installer: st.offer.installer, seen: false };
  st.offer = null;
  Object.assign(s, { version: s.latest.tag, releaseKept: plan.kept });
  st.log(`updated to ${s.version}: ${plan.put.length} files, ${plan.drop.length} taken away, left alone: ${Object.keys(plan.kept).join(', ') || 'nothing'}`);
  return told;
}

module.exports = { look, offer, mayAlone, install };
