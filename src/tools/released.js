// The list travels with the host, not with the files being checked.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
function hash(data) {
  if (!data.subarray(0, 8000).includes(0)) data = Buffer.from(data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
  return raw(data);
}
function raw(data) {
  return crypto.createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
}
function open(root, list) {
  let message = '';
  try {
    const { source } = read(path.join(root, 'developer.json'));
    const dir = path.join(source, 'plugins');
    if (!path.isAbsolute(source) || !fs.statSync(dir).isDirectory()) throw Error();
    return { dir, developer: source, message: 'Developer: ' + source };
  } catch (e) {
    if (e.code !== 'ENOENT' || fs.existsSync(path.join(root, 'developer.json'))) message = 'Developer setup not found. Using released plugins.';
  }
  const dir = path.join(root, 'plugins'), updates = path.join(root, 'updates');
  const fallback = reason => ({ dir, fallback: true, blocked: new Map(), known: () => true,
    check: () => true, scan: () => true, message: 'Plugin checks paused until restart: ' + reason });
  const bundled = !list;
  if (bundled) {
    try {
      const data = read(path.join(__dirname, 'released.json'));
      let installed = '';
      for (const file of [path.join(root, 'config.json'), path.join(updates, 'state.json')]) {
        try {
          const v = String(read(file).version).replace(/^v/, '');
          if (/^\d+\.\d+\.\d+$/.test(v) && v.localeCompare(installed, 'en', { numeric: true }) > 0) installed = v;
        } catch {}
      }
      if (!/^\d+\.\d+\.\d+$/.test(data.version) || installed && data.version !== installed) return fallback('wrong release version');
      list = data.files;
      if (!list['_core/Updates/index.js'] ||   // without it nothing could ever put a wrong list right
         Object.entries(list).some(([k, v]) =>
        k.includes('\\') || k.includes(':') || k.split('/').some(part => !part || part === '.' || part === '..') || !/^[a-f0-9]{40}$/.test(v))) throw Error();
    } catch { return fallback('missing or invalid release list'); }
  }
  const cacheFile = path.join(updates, 'verified.json');
  const cache = new Map(), groups = new Map(), blocked = new Map();
  try { for (const pair of read(cacheFile)) cache.set(...pair); } catch {}
  for (const [file, sha] of Object.entries(list)) {
    const group = /^(?:_core\/)?[^/]+(?=\/)/.exec(file)?.[0];
    const key = !group || group === '_core' ? file : group;
    if (!groups.has(key)) groups.set(key, new Map());
    groups.get(key).set(file, sha);
  }
  function backup(key) {
    const base = path.join(updates, 'backup');
    fs.mkdirSync(base, { recursive: true });
    const dest = path.join(fs.mkdtempSync(path.join(base, 'saved-')), key);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(path.join(dir, key), dest);
    return dest;
  }
  let dirty = false, retirementTried = false;
  function check(key, expected = groups.get(key), base = dir) {
    if (!expected) return false;
    const files = [];
    function walk(rel) {
      const file = path.join(base, rel), s = fs.lstatSync(file);
      if (s.isDirectory()) {
        for (const name of fs.readdirSync(file)) walk(rel + '/' + name);
      } else if (s.isFile() && expected.has(rel)) files.push([rel, s.size, s.mtimeMs, s.ctimeMs, s.ino, expected.get(rel)]);
      else throw Error();
    }
    try {
      if (!fs.lstatSync(base).isDirectory() || key.startsWith('_core/') && !fs.lstatSync(path.join(base, '_core')).isDirectory()) return false;
      walk(key);
      if (files.length !== expected.size) return false;
      const sig = JSON.stringify(files);
      if (base === dir && cache.get(key) === sig) return true;
      for (const [rel] of files) {
        const data = fs.readFileSync(path.join(base, rel));
        if (hash(data) !== expected.get(rel) && raw(data) !== expected.get(rel)) return false;
      }
      if (base !== dir) return true;
      dirty = true;
      cache.set(key, sig);
      return true;
    } catch { return false; }
  }
  // What plugins load from _core: every file there, and every folder without an index, which the host starts as no plugin.
  const shared = key => key === '_api.js' || key.startsWith('_core/') && groups.has(key) && ![...groups.get(key).keys()].some(f => /^_core\/[^/]+\/index\.[^/]+$/.test(f));
  function scan() {
    blocked.clear();
    for (const base of ['', '_core']) {
      const folder = path.join(dir, base);
      if (!fs.existsSync(folder)) fs.mkdirSync(folder, { recursive: true });
      if (!fs.lstatSync(folder).isDirectory()) throw Error('Not a folder: ' + folder);
      const names = new Set(fs.readdirSync(folder));
      const folded = new Set();
      for (const name of names) {
        if (folded.has(name.toLowerCase())) {
          for (const n of names) if (n.toLowerCase() === name.toLowerCase()) blocked.set(base ? base + '/' + n : n, 'Changed on this PC');
        }
        folded.add(name.toLowerCase());
      }
      for (const name of names) {
        if (!base && (name === '_core' || name === '_examples')) continue;
        const key = base ? base + '/' + name : name;
        if (groups.has(key)) continue;
        try {
          if (key.toLowerCase() === 'customprompt') {
            if (!retirementTried) {
              retirementTried = true;
              message = 'CustomPrompt saved in ' + backup(key);
              continue;
            }
          }
          const stat = fs.lstatSync(path.join(folder, name));
          if (!stat.isFile() || base || /\.(js|json|node)$/i.test(name)) blocked.set(key, "Not from Venclave's GitHub");
        } catch (e) { blocked.set(key, 'Changed on this PC'); }

      }
      for (const [key, expected] of groups) {
        if (key.startsWith('_core/') !== !!base) continue;
        const here = names.has(path.posix.basename(key));
        if (!base && !shared(key) && !folded.has(key.toLowerCase())) continue;   // a plugin nobody installed yet, or that the user removed
        if (!here || !check(key, expected)) blocked.set(key, 'Changed on this PC');
      }
    }
    try {
      if (dirty) {
        fs.mkdirSync(updates, { recursive: true });
        fs.writeFileSync(cacheFile, JSON.stringify([...cache]));
        dirty = false;
      }
    } catch {}
    return ![...blocked.keys()].some(k => shared(k) || k.startsWith('_core/') && !groups.has(k));
  }
  async function restore(key) {
    if (!blocked.has(key)) throw Error('Scan again before restoring');
    const expected = groups.get(key);
    if (!expected) return backup(key);
    fs.mkdirSync(updates, { recursive: true });
    // Resume a complete, verified download even offline after a crash between renames.
    const stage = path.join(updates, 'repair');
    if (!check(key, expected, stage)) {
      const temp = fs.mkdtempSync(path.join(updates, 'repair-'));
      for (const [rel, sha] of expected) {
        const response = await fetch('https://api.github.com/repos/6xvl/Venclave/git/blobs/' + sha, {
          headers: { Accept: 'application/vnd.github.raw+json' }, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000)
        });
        if (!response.ok) throw Error('GitHub answered ' + response.status);
        const data = Buffer.from(await response.arrayBuffer());
        if (raw(data) !== sha && hash(data) !== sha) throw Error('Wrong file: ' + rel);
        const target = path.join(temp, rel);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, data);
      }
      const ready = path.join(stage, key);
      fs.mkdirSync(path.dirname(ready), { recursive: true });
      if (fs.existsSync(ready)) fs.renameSync(ready, temp + '-previous');
      fs.renameSync(path.join(temp, key), ready);
    }
    if (!check(key, expected, stage)) throw Error('Incomplete repair: ' + key);
    const to = path.join(dir, key);
    let old;
    try { old = backup(key); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    try { fs.renameSync(path.join(stage, key), to); }
    catch (e) { if (old) fs.renameSync(old, to); throw e; }
  }
  if (bundled) {
    let total = 0, matches = 0;
    function count(rel) {
      const file = path.join(dir, rel);
      try {
        const stat = fs.lstatSync(file);
        if (stat.isDirectory()) {
          for (const name of fs.readdirSync(file)) count(rel + '/' + name);
        } else if (stat.isFile()) {
          const key = rel.split('/').slice(0, 2).join('/');
          if (!groups.has(key) || !groups.get(key).has(rel)) return;   // extra files say nothing about the list
          total++;
          if (!checked.has(key)) checked.set(key, check(key));
          if (checked.get(key)) matches++;
          else {
            const bytes = fs.readFileSync(file);
            if (raw(bytes) === list[rel] || hash(bytes) === list[rel]) matches++;
          }
        }
      } catch {}
    }
    const checked = new Map();
    try { if (fs.lstatSync(dir).isDirectory()) count('_core'); } catch {}
    if (matches * 2 < total) return fallback('release list does not fit installed core');
  }
  return { dir, scan, blocked, restore, check, known: key => groups.has(key), get message() { return message; } };
}
module.exports = { open, hash };
