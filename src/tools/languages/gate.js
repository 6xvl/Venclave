// The one gate between plugins and Claude. Whatever the language, every call a plugin makes comes through
// Gate.call and is looked up in calls.js; every event a plugin gets goes out through Gate.emit.
// A gate also remembers what its plugin put into Claude, and close() takes all of it out again.
const CALLS = require('./calls');

const PAGE = /^https:\/\/claude\.ai\//;
const gates = new Set();
let watching = null;

function isPage(wc) {
  try { return !wc.isDestroyed() && PAGE.test(wc.getURL()); } catch (e) { return false; }
}

// One set of listeners for all plugins, there only while a plugin runs.
function watch(electron) {
  if (watching) return;
  const seen = new Map();
  const add = wc => {
    if (seen.has(wc)) return;
    const loaded = () => { if (isPage(wc)) for (const g of gates) g.pageLoaded(wc); };
    wc.on('dom-ready', loaded);
    const gone = () => seen.delete(wc);
    wc.once('destroyed', gone);
    seen.set(wc, { loaded, gone });
  };
  const created = (_e, wc) => add(wc);
  electron.app.on('web-contents-created', created);
  electron.webContents.getAllWebContents().forEach(add);
  watching = () => {
    electron.app.removeListener('web-contents-created', created);
    for (const [wc, { loaded, gone }] of seen) { try { wc.removeListener('dom-ready', loaded); wc.removeListener('destroyed', gone); } catch (e) {} }
    watching = null;
  };
}

class Gate {
  constructor(name, { electron, log, dataDir, uses, settings }) {
    Object.assign(this, { name, electron, log, dataDir, uses, settings, open: true, listeners: new Map(), cleanups: new Map(), onPage: new Map() });
    gates.add(this);
    watch(electron);
    // What JavaScript plugins get as ctx.venclave; other languages offer the same names.
    this.api = { on: (event, fn) => this.on(event, fn) };
    for (const c of Object.keys(CALLS)) this.api[c] = (...args) => this.call(c, args);
    this.api.every = (seconds, fn) => {
      const id = 'js' + this.cleanups.size + Math.random();
      this.on('timer', which => { if (which === id) return fn(); });
      return this.call('every', [seconds, id]);
    };
    const asked = new Map();
    let last = 0;
    this.on('answer', ({ id, button }) => { const fn = asked.get(id); asked.delete(id); if (fn) return fn(button); });
    this.api.notice = async (about, fn) => {
      const id = ++last;
      if (fn) asked.set(id, fn);
      try { await this.call('notice', [about, id]); } catch (e) { asked.delete(id); throw e; }
    };
  }

  pages() { return this.electron.webContents.getAllWebContents().filter(isPage); }

  async call(name, args) {
    if (!this.open) throw new Error('the plugin is off');
    if (!Object.prototype.hasOwnProperty.call(CALLS, name)) throw new Error('there is no call named ' + name);
    const call = CALLS[name], given = Array.isArray(args) ? args : [];
    if (call.listed && this.uses && !this.uses.includes(name)) throw new Error(`${name} is not in this plugin's "uses"`);
    Object.entries(call.args).forEach(([arg, type], i) => {
      if (type === 'text' && typeof given[i] !== 'string') throw new Error(`${name}: ${arg} must be text`);
      if (type === 'number' && !Number.isFinite(given[i])) throw new Error(`${name}: ${arg} must be a number`);
    });
    return call.run(this, ...given);
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(fn);
  }

  emit(event, data) {
    if (!this.open) return;
    for (const fn of this.listeners.get(event) || []) {
      Promise.resolve().then(() => fn(data)).catch(e => this.log(event + ': ' + (e && e.message || e)));
    }
  }

  pageLoaded(wc) {
    if (!this.open) return;
    for (const fn of this.onPage.values()) fn(wc);
    this.emit('page');
  }

  // Something to undo when the plugin stops. The same key replaces, and undoes, what was there before.
  keep(key, undo) {
    this.drop(key);
    this.cleanups.set(key, undo);
  }
  drop(key) {
    const undo = this.cleanups.get(key);
    this.cleanups.delete(key);
    if (undo) { try { undo(); } catch (e) {} }
  }

  close() {
    if (!this.open) return;
    this.open = false;
    for (const key of [...this.cleanups.keys()].reverse()) this.drop(key);
    this.listeners.clear();
    this.onPage.clear();
    gates.delete(this);
    if (!gates.size && watching) watching();
  }
}

// The calls a plugin's "uses" can name.
const LISTABLE = Object.keys(CALLS).filter(c => CALLS[c].listed);

module.exports = { Gate, LISTABLE };
