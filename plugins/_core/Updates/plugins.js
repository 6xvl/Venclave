// The plugins on GitHub's main: new ones wait for the user's click, removed ones go to the backup.
const fs = require('fs');
const path = require('path');
const rules = require('./rules');
const github = require('./github');
const record = require('./record');
const { local, download } = require('./files');

// What a new plugin says about itself, read without running it.
function describe(st, folder) {
  const tools = path.join(st.root, 'tools', 'languages'), code = ['index.js', 'index.ts'].map(f => path.join(folder, f)).find(f => fs.existsSync(f));
  const found = code && /\bdescription\s*:\s*(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/.exec(fs.readFileSync(code, 'utf8'));
  try { return require(path.join(tools, 'schema.js')).describe(folder, { description: found ? found[2].replace(/\\(.)/g, '$1') : '' }, require(path.join(tools, 'gate.js')).LISTABLE).description.slice(0, 300); }
  catch (e) { return e.message; }
}

async function add(st, main, commit, u) {
  const s = st.state, { name, tree } = main.folders.get(u), files = [...main.files.values()].filter(f => rules.unit(f.to) === u);
  if (!files.length) return;
  const temp = path.join(st.dir, 'get'), to = path.join(st.dir, 'new', name);
  await fs.promises.rm(temp, { recursive: true, force: true });
  await download(st, commit, files, f => path.join(temp, f.to.slice(8)));
  await record.clear(st, to, `plugins/${name}/`);
  if (fs.existsSync(path.join(st.root, 'plugins', name))) return;   // it was turned on, or put there, meanwhile
  record.move(path.join(temp, name), to);
  for (const f of files) record.learn(st, rules.key(f.to), f.sha);
  s.waiting[u] = { name, tree, description: describe(st, to) };
  if (s.latest) s.fresh[u] = s.latest.tag;
  record.save(st);
}

// False when its folder is in use. It then runs on, and is tried again at the next start only.
async function remove(st, stuck, name) {
  if (stuck.has(name)) return false;
  const host = globalThis.__claudePlugins, to = path.join(record.backup(st, 'removed'), 'plugins', name);
  await host._alone(name, async () => {
    await host._end(name);
    try { record.move(path.join(st.root, 'plugins', name), to); st.log(`${name} is no longer on GitHub, so it was moved to ${to}`); }
    catch (e) { stuck.add(name); st.log(`${name} is no longer on GitHub, but could not be moved: ${e.message}`); await host._settle(name); }
  });
  return !stuck.has(name);
}

async function look(st, stuck) {
  const s = st.state, now = await github.commit(st.stop.signal, 'main', s.main.etag);
  if (!now || now.sha === s.main.sha) return;
  const main = await github.tree(st.stop.signal, now.sha), here = await local(st, main.files);
  const plan = rules.listPlan({ main, local: here, known: s.known, waiting: s.waiting, had: s.had });
  for (const u of plan.withdraw) {
    const w = s.waiting[u], from = path.join(st.dir, 'new', w.name);
    if (fs.existsSync(from)) record.move(from, path.join(record.backup(st, 'new'), w.name));
    delete s.waiting[u];
    record.save(st);
  }
  // A plugin's first lines already run when the host lists it, on or off. So a new one stays out of the plugins folder until
  // the user turns it on.
  for (const u of plan.add) {
    if (globalThis.__claudePlugins.released(main.folders.get(u).name)) await add(st, main, now.sha, u);
  }
  let all = true;
  for (const u of plan.remove) if (!await remove(st, stuck, rules.units(here).get(u)[0].to.split('/')[1])) { plan.kept[u] = 'stuck'; all = false; }
  Object.assign(s, { listKept: plan.kept, had: plan.had, main: all ? now : {} });
}

function accept(st, u) {
  const { name } = st.state.waiting[u], to = path.join(st.root, 'plugins', name);
  if (fs.existsSync(to)) throw new Error('there is already a plugin ' + name);
  fs.renameSync(path.join(st.dir, 'new', name), to);
  delete st.state.waiting[u];
  st.state.had.push(u);
  record.save(st);
}

module.exports = { look, accept };
