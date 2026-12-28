// Looks on GitHub for new and removed plugins and for releases. The panel (PluginsV2) shows `status` and calls the rest,
// ask.js asks beside the chat. plugins.js and release.js do the work, rules.js decides, swap.js puts files in place. All it keeps is in
// %APPDATA%\Venclave\updates:
//   state.json   what came from GitHub, and what was found      new\     plugins that nobody has turned on yet
//   backup\      whatever was replaced or removed               stage\   the release being installed
const path = require('path');
const { definePlugin } = require('../../_api');
const rules = require('./rules');
const swap = require('./swap');
const github = require('./github');
const record = require('./record');
const plugins = require('./plugins');
const release = require('./release');
const lock = require('./lock');
const ask = require('./ask');

const FIRST = 5000, EVERY = 30 * 60 * 1000;
const RUN = Symbol.for('venclave.updates');
let active = null;

// What holds until Claude is started again, also when this file is replaced.
const run = () => globalThis[RUN] || (globalThis[RUN] = { rev: 0, checked: 0, later: null, done: null, stuck: new Set() });
const changed = () => { run().rev++; if (active) ask(module.exports.status(), act); };

function act(what) {
  if (what === 'page') { const url = module.exports.page(); if (url) active.open(url); changed(); }   // the question stays
  else module.exports[what]();
}

const JOBS = {
  offer: { go: st => release.offer(st, run().done), failed() {} },
  check: {
    async go(st) {
      run().checked = Date.now();
      st.quiet = false;
      await release.look(st);
      await release.offer(st, run().done);
      changed();
      await plugins.look(st, run().stuck);
      st.state.checked = Date.now();
    },
    failed(st) { st.quiet = true; },
  },
  update: {
    async go(st) { st.failed = ''; run().done = await release.install(st, run().done) || run().done; },
    failed(st, e) { st.failed = e.message; },
  },
};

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
  st.timer = setTimeout(() => begin(st, 'check').then(() => schedule(st)), wait);
}

const WHY = {
  own: 'GitHub has a plugin with this name too. Yours stays as it is.',
  gone: 'No longer on GitHub. It stays, because you changed or added files.',
  stuck: 'No longer on GitHub. Its folder is in use, so it goes at another start of Claude.',
  changed: 'Left alone by the update, because its files are not the ones from GitHub.',
  link: 'Left alone by the update, because it is behind a link.',
  held: 'Not updated: it may need the new version of files that you changed. They are named above.',
};
const PARTS = { runtime: 'Venclave itself', shared: 'the files plugins share', guide: 'the guide and examples' };

function needed() { if (!active) throw new Error('Updates is not running'); return active; }

module.exports = definePlugin({
  name: 'Updates',
  description: 'Looks on GitHub for new plugins and new versions of Venclave.',
  defaultEnabled: true,
  settings: { auto: { type: 'switch', label: 'Look by itself', default: true } },
  async start(ctx) {
    const st = {
      root: ctx.userDir, dir: path.join(ctx.userDir, 'updates'), log: ctx.log, open: url => ctx.electron.shell.openExternal(url), auto: await ctx.venclave.setting('auto'), state: null,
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
  },
  status() {
    const { state: s, auto, quiet, busy, failed, offer, unfinished } = needed(), { rev, later, done } = run(), notes = {}, parts = [], heldParts = [];
    for (const [u, why] of Object.entries({ ...s.releaseKept, ...s.listKept })) if (PARTS[u]) (why === 'held' ? heldParts : parts).push(PARTS[u]); else notes[u.split('/').pop()] = WHY[why];
    return {
      rev, auto, checked: s.checked, quiet, busy, failed, offer, done, unfinished, notes, parts, heldParts,
      later: !!offer && later === offer.version,
      waiting: Object.values(s.waiting).map(({ name, description }) => ({ name, description })),
    };
  },
  check() { return begin(needed(), 'check'); },
  update() { return begin(needed(), 'update'); },
  // Not now: asked again when Claude is started the next time.
  later() { const st = needed(); if (st.offer) run().later = st.offer.version; if (run().done) run().done.seen = true; st.failed = ''; changed(); },
  page() { const { latest } = needed().state; return latest && github.page(latest.tag); },
  // The user turns a new plugin on: only now it comes to the others. The host starts it.
  async accept(name) {
    const st = needed(), u = 'plugins/' + rules.key(name), go = () => { const is = !!st.state.waiting[u]; if (is) plugins.accept(st, u); return is; };
    try { return await (st.click = st.locked ? (async () => go())() : locked(st, 5000, async () => go())); } finally { changed(); }
  },
});
