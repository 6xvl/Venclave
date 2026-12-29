// Looks on GitHub for new and removed plugins and for releases. The panel (PluginsV2) shows `status` and calls the rest,
// ask.js asks beside the chat. plugins.js and release.js do the work, rules.js decides, swap.js puts files in place. All it keeps is in
// %APPDATA%\Venclave\updates:
//   state.json   what came from GitHub, and what was found      new\     plugins that nobody has turned on yet
//   backup\      whatever was replaced or removed               stage\   the release being installed
const fs = require('fs');
const path = require('path');
const { definePlugin } = require('../../_api');
const { title } = require('../titles');
const rules = require('./rules');
const swap = require('./swap');
const github = require('./github');
const record = require('./record');
const plugins = require('./plugins');
const release = require('./release');
const lock = require('./lock');
const ask = require('./ask');
const renew = require('./renew');
const { run } = require('../updating');
const { manager } = require('../chats');

const FIRST = 5000, EVERY = 10 * 60 * 1000;
let active = null;

function changed() {
  run().rev++;
  if (!active) return;
  const now = module.exports.status();
  ask(now, act);
  if (now.done && now.done.alone && !now.done.installer) run().done.seen = true;   // a note leaves by itself
  for (const fn of run().heard) try { fn(now); } catch (e) { active.log(e.message); }
}

function act(what) {
  if (what === 'page') { const url = module.exports.page(); if (url) active.open(url); changed(); }   // the question stays
  else module.exports[what]();
}

// A newer release takes the place of what is said about the last one.
async function offer(st) { await release.offer(st, run().done); if (st.offer) run().done = null; }

const JOBS = {
  offer: { go: offer, failed() {} },
  check: {
    async go(st) {
      run().checked = Date.now();
      st.quiet = false;
      await release.look(st);
      await offer(st);
      changed();
      await plugins.look(st, run().stuck);
      st.state.checked = Date.now();
    },
    failed(st) { st.quiet = true; },
  },
  update: { go: st => put(st), failed(st, e) { st.failed = e.message; } },
  // Without a question. Plugins are loaded anew then, which cuts off answers they carry, here and in another Claude.
  alone: {
    async go(st) {
      await offer(st);
      const app = manager(st.modules), may = async () => !(app && [...app.sessions.values()].some(chat => chat.isRunning)) && await st.place.alone();
      if (release.mayAlone(st) && await may()) await put(st, may);
    },
    failed(st, e) { st.failed = e.message; },
  },
};

async function put(st, may) {
  st.failed = '';
  try {
    const done = await release.install(st, run().done, may);
    if (done) run().done = { ...done, alone: !!may };
  } catch (e) {
    if (!st.stop.signal.aborted && st.state.latest) st.state.tried = st.state.latest.tag;
    throw e;
  }
}

// Nobody else works on the files meanwhile, in this Claude or another, and what another one wrote down is read first.
async function locked(st, patience, work) {
  const free = await lock(st.root, st.stop.signal, patience);
  try { st.locked = true; record.load(st); return await work(); }
  finally { st.locked = false; await free(); }
}

// One job after the other; a stop waits for the one that runs.
function begin(st, name) {
  const { go, failed } = JOBS[name];
  return st.work = st.work.then(async () => {
    if (st.stop.signal.aborted) return;
    st.busy = name; changed();
    try { await locked(st, 30000, async () => { try { await go(st); } finally { record.save(st); } }); }
    catch (e) { if (!st.stop.signal.aborted) { failed(st, e); st.log(`${name}: ${e.message}`); } }
    st.busy = null; st.unfinished = swap.unfinished(st.root); changed();
  });
}

function schedule(st) {
  if (active !== st || !st.auto) return;
  const wait = run().checked ? Math.max(FIRST, run().checked + EVERY - Date.now()) : FIRST;
  st.timer = setTimeout(async () => {
    st.soon = !run().checked && st.install;   // it installs right away, so there is nothing to ask yet
    await begin(st, 'check');
    const alone = st.soon && release.mayAlone(st);
    st.soon = false;
    if (alone) await begin(st, 'alone'); else changed();
    schedule(st);
  }, wait);
}

const WHY = {
  own: 'GitHub has a plugin with this name too. Yours stays as it is.',
  stuck: 'No longer on GitHub. Its folder is in use, so it goes at another start of Claude.',
  link: 'Left alone by the update, because it is behind a link.',
};
const PARTS = { runtime: 'Venclave itself', shared: 'the files plugins share', guide: 'the guide and examples' };

function installed(root) { try { return String(JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8').replace(/^\uFEFF/, '')).version || ''); } catch (e) { return ''; } }
// The newer of what the installer and the last update brought. After one that was taken back it can't be told.
function versionOf({ state: s, offer, installed }) {
  const taken = offer && offer.files && s.latest.tag === s.version;
  return taken ? '' : (rules.newer(s.version, installed) ? s.version : installed).replace(/^v/, '');
}

// A release that came while the last update still waits for the next start: until then it can only be told.
function newerOf({ state: s, unfinished }) { return unfinished && s.latest && rules.newer(s.latest.tag, s.version) ? s.latest.tag.replace(/^v/, '') : ''; }

function needed() { if (!active) throw new Error('Updates is not running'); return active; }

module.exports = definePlugin({
  name: 'Updates',
  description: 'Looks on GitHub for new plugins and new versions of Venclave.',
  defaultEnabled: true,
  settings: {
    auto: { type: 'switch', label: 'Look for updates', default: true },
    install: { type: 'switch', label: 'Update automatically', default: true },
  },
  async start(ctx) {
    const st = {
      root: ctx.userDir, dir: path.join(ctx.userDir, 'updates'), log: ctx.log, open: url => ctx.electron.shell.openExternal(url), auto: await ctx.venclave.setting('auto'), install: await ctx.venclave.setting('install'), state: null,
      modules: ctx.modules || process.mainModule.require('module')._cache, place: await lock.attend(ctx.userDir), installed: installed(ctx.userDir),
      stop: new AbortController(), work: Promise.resolve(), click: null, timer: null, locked: false,
      busy: null, offer: null, failed: '', quiet: false, unfinished: swap.unfinished(ctx.userDir),
    };
    record.load(st);
    active = st;
    if (run().checked) begin(st, 'offer');   // loaded anew in a running app: what was found before still holds
    schedule(st);
    changed();
  },
  async stop() {
    const st = active;
    active = null;
    if (!st) return;
    clearTimeout(st.timer);
    st.stop.abort();
    await Promise.allSettled([st.work, st.click]);
    await st.place.leave();
  },
  status() {
    const st = needed(), { state: s, auto, quiet, failed, offer, unfinished } = st, { rev, later, done } = run(), notes = {}, parts = [], newer = newerOf(st);
    for (const [u, why] of Object.entries({ ...s.releaseKept, ...s.listKept })) if (PARTS[u]) parts.push(PARTS[u]); else notes[u.split('/').pop()] = WHY[why];
    return {
      rev, auto, install: st.install, checked: s.checked, quiet, busy: st.busy === 'alone' ? 'update' : st.busy, failed, offer, done, unfinished, notes, parts,
      version: versionOf(st), latest: s.latest?.tag.replace(/^v/, '') || '', quietly: st.busy === 'alone' || !!st.soon,
      atStart: auto && st.install && !done && !failed && release.mayAlone(st),   // comes by itself, now or at the next start
      newer, later: !!(offer || newer) && later === (offer ? offer.version : newer),
      waiting: Object.values(s.waiting).map(({ name, description }) => ({ name, title: title(name), description })),
    };
  },
  check() { return begin(needed(), 'check'); },
  update() { return begin(needed(), 'update'); },
  // Not now: asked again when Claude is started the next time.
  later() { const st = needed(), what = st.offer ? st.offer.version : newerOf(st); if (what) run().later = what; if (run().done) run().done.seen = true; st.failed = ''; changed(); },
  // The rest of an update, without a restart. Not waited for: this plugin is stopped on the way.
  finish() {
    const st = needed(), r = run();
    if (r.renewing || !swap.unfinished(st.root)) return;
    r.renewing = true;
    // Afterwards this file has been read anew: `told` is the one that runs then.
    const end = failed => { r.renewing = false; globalThis.__claudePlugins.entries.get('Updates')?.module.told(failed); };
    st.work.then(() => renew(st.root)).then(() => {
      if (r.done) r.done = { ...r.done, restart: false, alone: true, seen: false };
      st.log('the new version runs, without a restart');
      end('');
    }).catch(e => { r.done = null; st.log('finish: ' + e.message); end(e.message); });   // it is offered again
  },
  told(failed) { if (active) Object.assign(active, { failed, unfinished: swap.unfinished(active.root) }); changed(); },
  page() { const { latest } = needed().state; return latest && github.page(latest.tag); },
  // The user turns a new plugin on: only now it comes to the others. The host starts it.
  async accept(name) {
    const st = needed(), u = 'plugins/' + rules.key(name), go = () => { const is = !!st.state.waiting[u]; if (is) plugins.accept(st, u); return is; };
    try { return await (st.click = st.locked ? (async () => go())() : locked(st, 5000, async () => go())); } finally { changed(); }
  },
});
