// Runs in the Claude main process from the app.asar stub. Loads enabled plugins from plugins/<Name>/index.<language>.
// Core plugins live in plugins/_core/<Name>/ and always run. Hot reload polls plugin folders + plugins.json.
const fs = require('fs');
const path = require('path');
const nodeRequire = require;
const USER_DIR = path.join(process.env.APPDATA || path.join(nodeRequire('os').homedir(), 'AppData', 'Roaming'), 'Venclave');
const ROOT = (typeof __venclaveRoot === 'string' && __venclaveRoot) ? __venclaveRoot : USER_DIR;

const DATA_DIR = path.join(USER_DIR, 'data');
const STATE_FILE = path.join(USER_DIR, 'plugins.json');
const LOG_FILE = path.join(ROOT, 'loader', 'plugins.log');
const LOG_MAX = 5 * 1024 * 1024;   // then it becomes plugins.old.log, in place of the one before
let logSize = -1;
function readConfig() {
  const file = path.join(USER_DIR, 'config.json');
  if (!fs.existsSync(file)) return {};
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) || {}; }
  catch (e) { log(file + ' is ignored: ' + e.message + ' (a \\ in a path is written \\\\)'); return {}; }
}
function readNodePath() {
  return process.env.VENCLAVE_NODE || readConfig().nodePath || 'C:\\Program Files\\nodejs\\node.exe';
}
// Claude's own PATH can be older or shorter than the one in Windows' settings, so both are searched.
function* searchPath() {
  yield* (process.env.PATH || '').split(';');
  for (const key of ['HKCU\\Environment', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment']) {
    try {
      const text = nodeRequire('child_process').execFileSync('reg', ['query', key, '/v', 'Path'], { encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
      const value = /REG_(?:EXPAND_)?SZ\s+(.*)/.exec(text);
      if (value) yield* value[1].trim().replace(/%([^%]+)%/g, (all, name) => process.env[name] || all).split(';');
    } catch (e) {}
  }
}
// A program a language needs: the path in config.json under its name, else the first one on PATH.
function findProgram(name) {
  const set = readConfig()[name];
  if (typeof set === 'string' && fs.existsSync(set)) return set;
  for (const dir of searchPath()) {
    if (!dir || /\\WindowsApps\\?$/i.test(dir)) continue;   // the Store's stand-ins only open the Store
    const file = path.join(dir.replace(/"/g, ''), name + '.exe');
    if (fs.existsSync(file)) return file;
  }
  throw new Error(name + ' is not installed, or not on PATH. You can set "' + name + '" to its path in ' + path.join(USER_DIR, 'config.json'));
}
const NODE_PATH = readNodePath();
const WATCH_MS = 1000;
const START_TIMEOUT_MS = 20000;
const STOP_TIMEOUT_MS = 20000;

function readState() {
  try { return lastState = parseState(); }
  catch (e) { return lastState; }   // a mistake in the file: the choices stay as they last were
}
let lastState = {};
function parseState() {
  let text;
  try { text = fs.readFileSync(STATE_FILE, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
  const j = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('it must be { "Name": true }');
  return j;
}
// Changes one choice. It throws rather than write over a file with a mistake in it, or lose the choice silently.
function saveChoice(name, on) {
  let state;
  try { state = parseState(); } catch (e) { throw new Error('plugins.json has a mistake, so nothing was changed: ' + e.message); }
  state[name] = on;
  const tmp = STATE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  try { fs.renameSync(tmp, STATE_FILE); } catch (e) { fs.rmSync(tmp, { force: true }); throw new Error('plugins.json could not be written: ' + e.message); }
}
function log(msg) {
  const line = new Date().toISOString() + ' ' + msg + '\n';
  try {
    if (logSize < 0) logSize = fs.existsSync(LOG_FILE) ? fs.statSync(LOG_FILE).size : 0;
    if (logSize > LOG_MAX) { fs.renameSync(LOG_FILE, path.join(ROOT, 'loader', 'plugins.old.log')); logSize = 0; }
    fs.appendFileSync(LOG_FILE, line);
    logSize += Buffer.byteLength(line);
  } catch (e) {}
}
function withTimeout(fn, ms, label) {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      reject(new Error(label + ' timed out after ' + ms + 'ms'));
    }, ms);
    if (timer.unref) timer.unref();
    Promise.resolve().then(fn).then(v => {
      if (done) return;
      done = true; clearTimeout(timer); resolve(v);
    }, e => {
      if (done) return;
      done = true; clearTimeout(timer); reject(e);
    });
  });
}

let host = globalThis.__claudePlugins;
if (!host) {
  let release;
  try { release = nodeRequire(path.join(ROOT, 'tools', 'released')).open(USER_DIR); }
  catch (e) { log('Plugins disabled: ' + e.message); return; }
  if (release.fallback) log(release.message);
  const PLUGIN_DIR = release.dir;
  const languages = nodeRequire(path.join(ROOT, 'tools', 'languages'));
  const { Settings, accepts } = nodeRequire(path.join(ROOT, 'tools', 'languages', 'schema.js'));
  const { Gate } = nodeRequire(path.join(ROOT, 'tools', 'languages', 'gate.js'));
  const tools = { require: nodeRequire, node: NODE_PATH, program: findProgram, cacheDir: path.join(USER_DIR, 'cache'), log };
  host = globalThis.__claudePlugins = {
    root: ROOT,
    dir: PLUGIN_DIR,
    developer: release.developer,
    needsReleaseList: !!release.fallback,
    released: name => !!release.known?.(name),
    get message() { return release.message; },
    async restore(name) {
      await release.restore(name);
      scan();
      return host.sync();
    },
    stateFile: STATE_FILE,
    acceptsSetting: accepts,
    noticeQueue() {
      // Plugins start together. The queue can keep questions before Notices starts.
      if (safe && (release.developer || (!release.blocked.has('_core/Notices') && release.check('_core/Notices'))))
        return nodeRequire(path.join(PLUGIN_DIR, '_core/Notices/queue'));
    },
    entries: new Map(),
    lastErrors: new Map(),
    watchMs: WATCH_MS,
    definePlugin(def) { return def; },
    _chains: new Map(),
    _watchTimer: null,
    _watchStarted: false,
  };

  let safe = false;
  const repairing = new Set();
  function scan() {
    safe = false;
    try { safe = release.developer || release.scan(); }
    catch (e) { log('Plugin check: ' + e.message); return; }
    if (release.developer) return;
    for (const key of release.blocked.keys()) {
      if (!(key.startsWith('_core/') || key === '_api.js') || repairing.has(key)) continue;
      repairing.add(key);
      log('Needs repair: ' + key);
      host.restore(key).then(() => repairing.delete(key), e => {
        log('Cannot restore ' + key + ': ' + e.message);
        setTimeout(() => repairing.delete(key), 60000).unref();
      });
    }
  }
  host.notify = () => {
    if (!safe || release.developer || !host.entries.get('Notices')?.started) return;
    const text = [release.message, ...release.blocked.keys()].filter(Boolean).join('\n');
    const file = path.join(USER_DIR, 'updates', 'last-notice.txt');
    try {
      if ((fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '') === text) return;
      if (text) nodeRequire(path.join(PLUGIN_DIR, '_core/Notices/queue')).show({ type: 'note', title: 'Check the Plugins tab', text: text.slice(0, 400) }, { slot: 'plugins' });
      fs.writeFileSync(file, text);
    } catch (e) { log(e.message); }
  };
  scan();
  host._catalog = function () {
    const out = new Map();
    if (!safe) return out;
    const addDir = (base, core) => {
      let names = [];
      try { names = fs.readdirSync(base, { withFileTypes: true }).filter(d => d.isDirectory() && (core || !d.name.startsWith('_'))).map(d => d.name).sort(); } catch (e) {}
      for (const name of names) {
        if (release.developer && core && name === 'Updates') continue;
        const key = (core ? '_core/' : '') + name;
        if (!release.developer && (!release.known(key) || release.blocked.has(key))) continue;
        if (name === 'Updates' && release.blocked?.has('_core/Notices')) continue;
        if (['Providers', 'SmartRouter'].includes(name) && release.blocked?.has('ChatSearch')) continue;
        if (name === 'SmartRouter' && release.blocked?.has('Providers')) continue;
        let found;
        try { found = languages.find(path.join(base, name)); } catch { continue; }
        if (found && !out.has(name)) out.set(name, { file: found.file, language: found.lang.name, core });
      }
    };
    addDir(path.join(PLUGIN_DIR, '_core'), true);
    addDir(PLUGIN_DIR, false);
    return out;
  };

  host._clearPluginCache = function (file) {
    const dir = path.dirname(file);
    for (const key of Object.keys(nodeRequire.cache)) {
      try {
        if (key === file || key.startsWith(dir + path.sep) ||
            (path.basename(dir) === 'Providers' && (key === path.join(PLUGIN_DIR, '_core', 'voices.js') || key.startsWith(path.join(PLUGIN_DIR, '_core', '_voices') + path.sep)))) delete nodeRequire.cache[key];
      } catch (e) {}
    }
  };

  // Each plugin's files as they were when it was loaded. The watcher reloads a plugin when they differ.
  host._seen = new Map();
  host._load = function (name, file, core) {
    if (!release.developer && !release.check((core ? '_core/' : '') + name)) throw Error('Changed on this PC');
    host._clearPluginCache(file);
    const mod = languages.open(name, file, tools).module;
    return {
      name,
      file,
      core: core === true,
      module: mod,
      started: false,
      error: null,
      cleanup: null,
    };
  };

  host._ctx = function (entry) {
    const electron = process.mainModule.require('electron');
    const say = msg => log(entry.name + ': ' + msg);
    if (!entry.gate) entry.gate = new Gate(entry.name, { electron, log: say, dataDir: DATA_DIR, uses: entry.module.uses, settings: new Settings(entry.name, entry.module.settings, DATA_DIR) });
    return {
      gate: entry.gate,
      venclave: entry.gate.api,
      // For a plugin that ends while it should be running.
      failed: why => {
        host._closeGate(entry);
        entry.started = false;
        entry.error = String(why);
        host.lastErrors.set(entry.name, entry.error);
        say('failed: ' + entry.error);
      },
      electron,
      app: electron.app,
      webContents: electron.webContents,
      pluginDir: path.dirname(entry.file),
      userDir: USER_DIR,
      nodePath: NODE_PATH,
      root: ROOT,
      log: say,
    };
  };

  // Whatever the plugin put into Claude through its gate goes with it, however it ended.
  host._closeGate = function (entry) {
    if (entry.gate) entry.gate.close();
    entry.gate = null;
  };

  const historyFile = path.join(DATA_DIR, 'started.json');
  let history = new Set();
  try {
    const saved = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
    if (Array.isArray(saved)) history = new Set(saved);
  } catch {}
  host.wasEnabled = name => history.has(name);

  host._start = async function (entry) {
    if (entry.started) return;
    entry.error = null;
    try {
      const mod = entry.module;
      const ctx = host._ctx(entry);
      if (typeof mod.start === 'function') {
        host.lastErrors.delete(entry.name);
        const r = await withTimeout(() => mod.start(ctx), mod.startTimeout || START_TIMEOUT_MS, entry.name + ' start');
        if (typeof r === 'function') entry.cleanup = r;
      }
      if (!entry.gate) throw new Error(entry.error || 'it ended while starting');
      entry.started = true;
      if (!entry.core && !history.has(entry.name)) {
        history.add(entry.name);
        try {
          fs.mkdirSync(DATA_DIR, { recursive: true });
          fs.writeFileSync(historyFile + '.tmp', JSON.stringify([...history]));
          fs.renameSync(historyFile + '.tmp', historyFile);
        } catch (e) { log('could not save plugin start history: ' + e.message); }
      }
      log('started ' + entry.name);
    } catch (e) {
      entry.error = String(e && e.message ? e.message : e);
      entry.started = false;
      host._closeGate(entry);
      host.lastErrors.set(entry.name, entry.error);
      log('start failed ' + entry.name + ': ' + entry.error);
    }
  };

  host._stop = async function (entry) {
    if (!entry.started) return;
    entry.error = null;
    try {
      const mod = entry.module;
      const ctx = host._ctx(entry);
      ctx.gate.drop('notices');   // first, so that it still hears that its questions are closed
      await withTimeout(() => {
        if (typeof mod.stop === 'function') return mod.stop(ctx);
        if (typeof entry.cleanup === 'function') return entry.cleanup();
      }, STOP_TIMEOUT_MS, entry.name + ' stop');
      log('stopped ' + entry.name);
    } catch (e) {
      entry.error = String(e && e.message ? e.message : e);
      host.lastErrors.set(entry.name, entry.error);
      log('stop failed ' + entry.name + ': ' + entry.error);
    }
    host._closeGate(entry);
    entry.started = false;
    entry.cleanup = null;
  };

  // One thing at a time for each plugin; a slow one holds up nobody else.
  host._alone = function (name, fn) {
    const run = (host._chains.get(name) || Promise.resolve()).then(fn);
    const quiet = run.catch(() => {});
    host._chains.set(name, quiet);
    quiet.then(() => { if (host._chains.get(name) === quiet) host._chains.delete(name); });
    return run;
  };

  host._end = async function (name) {
    const entry = host.entries.get(name);
    if (entry) await host._stop(entry);
    host.entries.delete(name);
  };

  // Brings one plugin to what plugins.json and its folder say at this moment.
  host._settle = async function (name) {
    const info = host._catalog().get(name);
    if (!info) return host._end(name);
    const state = readState();
    const entry = host.entries.get(name);
    let want;
    if (info.core) want = true;
    else if (Object.prototype.hasOwnProperty.call(state, name)) want = state[name] === true;
    else if (entry) want = entry.module.defaultEnabled === true;
    else {
      try { want = host._load(name, info.file, info.core).module.defaultEnabled === true; }
      catch (e) { want = false; }
    }
    if (!want) return host._end(name);
    if (!entry) {
      host._seen.set(name, host._signature(name, info.file));   // before it is read: a later edit always differs
      try {
        const fresh = host._load(name, info.file, info.core);
        host.entries.set(name, fresh);
        await host._start(fresh);
      } catch (e) {
        host.lastErrors.set(name, String(e && e.message ? e.message : e));
        log('load failed ' + name + ': ' + e.message);
      }
    } else if (!entry.started && !entry.error) {   // a broken one waits for an edit, Reload or its switch
      await host._start(entry);
    }
  };

  host.sync = async function () {
    const names = new Set([...host._catalog().keys(), ...host.entries.keys()]);
    await Promise.all([...names].map(name => host._alone(name, () => host._settle(name))));
    return host.list();
  };

  host.reload = async function (names) {
    await Promise.all([].concat(names).map(name => host._alone(name, async () => {
      await host._end(name);
      host.lastErrors.delete(name);
      const info = host._catalog().get(name);
      host._clearPluginCache(info ? info.file : path.join(PLUGIN_DIR, name, 'index.js'));
      await host._settle(name);
    })));
    return host.list();
  };

  host.setEnabled = async function (name, on) {
    const info = host._catalog().get(name);
    if (!(info && info.core)) {
      saveChoice(name, on === true);
    }
    await host._alone(name, () => host._settle(name));
    return host.list();
  };

  // Saves what the user chose; a running plugin starts again with it.
  host.setSetting = (name, key, value) => host.setSettings(name, { [key]: value });
  host.setSettings = function (name, values) {
    const info = host._catalog().get(name);
    if (!info) return Promise.reject(new Error('there is no plugin ' + name));
    const entry = host.entries.get(name);
    try { new Settings(name, (entry || host._load(name, info.file, info.core)).module.settings, DATA_DIR).setMany(values); } catch (e) { return Promise.reject(e); }
    return entry ? host.reload(name) : host._alone(name, () => host._settle(name)).then(() => host.list());
  };

  host.list = function () {
    const state = readState();
    const catalog = host._catalog();
    const names = new Set([...catalog.keys(), ...host.entries.keys(), ...host.lastErrors.keys()]);
    const out = [];
    for (const [key, reason] of release.blocked || []) {
      const core = key.startsWith('_core/') || key === '_api.js';
      out.push({ name: key, core, blocked: true, error: core ? key + ': ' + reason : reason, settings: [] });
      names.delete(key);
    }
    for (const name of [...names].sort()) {
      const entry = host.entries.get(name);
      const info = catalog.get(name);
      const core = !!(info && info.core) || !!(entry && entry.core);
      const mod = entry && entry.module;
      let enabled = core ? true : (Object.prototype.hasOwnProperty.call(state, name) ? state[name] === true : undefined);
      let description = mod && mod.description || '';
      let defaultEnabled = mod && mod.defaultEnabled === true;
      let about = mod;
      if (!entry && info) {
        try {
          const m = host._load(name, info.file, info.core).module;
          description = m.description || '';
          about = m;
          defaultEnabled = m.defaultEnabled === true;
          if (enabled === undefined) enabled = defaultEnabled;
        } catch (e) {}
      }
      if (enabled === undefined) enabled = defaultEnabled;
      out.push({
        name,
        core,
        required: core,
        enabled,
        started: !!(entry && entry.started),
        error: (entry && entry.error) || host.lastErrors.get(name) || null,
        warning: (entry && entry.started && entry.module.warning) || null,
        description,
        defaultEnabled,
        language: info ? info.language : '',
        uses: about ? about.uses : null,
        settings: about ? new Settings(name, about.settings, DATA_DIR).list() : [],
      });
    }
    return out;
  };

  host.status = function (name) {
    if (name) {
      const item = host.list().find(p => p.name === name);
      const entry = host.entries.get(name);
      if (!item) return { name, found: false };
      let pluginStatus = null;
      if (entry && entry.module && typeof entry.module.status === 'function') {
        try { pluginStatus = entry.module.status(); } catch (e) { pluginStatus = { error: String(e) }; }
      }
      return { ...item, found: true, plugin: pluginStatus };
    }
    return host.list();
  };

  host._dirSignature = function (dir) {
    const parts = [];
    const walk = d => {
      let ents = [];
      try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
      ents.sort((a, b) => a.name.localeCompare(b.name));
      for (const ent of ents) {
        const p = path.join(d, ent.name);
        let st;
        try { st = fs.statSync(p); } catch (e) { continue; }
        if (ent.isDirectory()) walk(p);
        else parts.push(p.slice(dir.length) + ':' + st.mtimeMs + ':' + st.size);
      }
    };
    walk(dir);
    return parts.join('|');
  };

  // Providers also starts anew when the voices it carries change.
  host._signature = (name, file) => {
    const own = host._dirSignature(path.dirname(file));
    if (name !== 'Providers') return own;
    let voices = 0;
    try { voices = fs.statSync(path.join(PLUGIN_DIR, '_core', 'voices.js')).mtimeMs; } catch (e) {}
    return [own, voices, host._dirSignature(path.join(PLUGIN_DIR, '_core', '_voices'))].join('|');
  };

  host._scanSignatures = function () {
    const catalog = host._catalog();
    const sigs = new Map();
    for (const [name, info] of catalog) sigs.set(name, host._signature(name, info.file));
    return { catalog, sigs };
  };

  host._stateSignature = function () {
    try {
      const st = fs.statSync(STATE_FILE);
      return st.mtimeMs + ':' + st.size + ':' + fs.readFileSync(STATE_FILE, 'utf8');
    } catch (e) { return 'missing'; }
  };

  host._startWatch = function () {
    if (host._watchStarted) return;
    host._watchStarted = true;
    let stateSig = host._stateSignature();
    const reloads = new Map();   // plugin -> when its last edits were seen
    host._watchTimer = setInterval(() => {
      try {
        scan();
        host.notify();
        const ss = host._stateSignature();
        if (ss !== stateSig) {
          stateSig = ss;
          try { parseState(); } catch (e) { log('plugins.json has a mistake, the last choices are kept: ' + e.message); }
          host.sync().catch(e => log('watch: ' + e.message));
        }
        const cur = host._scanSignatures();
        const changed = [];
        for (const [name, sig] of cur.sigs) {
          if (host._seen.get(name) !== sig) { changed.push(name); host._seen.set(name, sig); }
        }
        for (const name of [...host._seen.keys()]) {
          if (!cur.catalog.has(name)) { changed.push(name); host._seen.delete(name); }
        }
        for (const name of changed) {
          const now = Date.now();
          const recent = (reloads.get(name) || []).filter(t => now - t < 15000).concat(now);
          reloads.set(name, recent);
          const work = recent.length <= 10 ? host.reload(name) : host._alone(name, async () => {
            const entry = host.entries.get(name);
            if (!entry || entry.error) return;
            await host._stop(entry);
            entry.error = 'its folder keeps changing, so it was stopped. A plugin should write its files somewhere else.';
            host.lastErrors.set(name, entry.error);
            log(name + ': ' + entry.error);
          });
          work.catch(e => log('watch: ' + e.message));
        }
      } catch (e) {
        log('watch: ' + (e && e.message ? e.message : String(e)));
      }
    }, host.watchMs);
    if (host._watchTimer.unref) host._watchTimer.unref();
  };
}

return (async () => {
  await host.sync();
  host.notify();
  host._startWatch();
  return JSON.stringify(host.list());
})();
