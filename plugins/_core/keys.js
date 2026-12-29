// The keys typed in the Providers tab, one file each, in a folder that only this Windows user can open.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const run = require('util').promisify(require('child_process').execFile);

async function lock(folder) {
  fs.mkdirSync(folder, { recursive: true });
  if (process.platform !== 'win32') return fs.chmodSync(folder, 0o700);
  const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'), hidden = { windowsHide: true, timeout: 10000 };
  const { stdout } = await run(path.join(system, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], hidden);
  const [user] = /S-1-[\d-]+/.exec(stdout);
  await run(path.join(system, 'icacls.exe'), [folder, '/inheritance:r', '/grant:r', `*${user}:(OI)(CI)F`], hidden);
}

// Told as a sentence of its own: the error of a program can have anything in it.
function checked(key) {
  const text = String(key).trim();
  if (!/^[\x21-\x7e]{1,4096}$/.test(text)) throw new Error('This does not look like a key: it has a space or a special character in it.');
  return text;
}

// <id>.key is the key alone, as every version reads it. <id>.for says where a key may go, by the key's fingerprint, so
// an address never gets a key that was given for another one.
function keys(folder) {
  let locked;
  const file = (id, end = '.key') => path.join(folder, id + end);
  const print = key => crypto.createHash('sha256').update(key).digest('hex');
  function write(target, value) {
    try {
      fs.writeFileSync(target + '.new', value, { mode: 0o600 });
      fs.renameSync(target + '.new', target);
    } finally { try { fs.rmSync(target + '.new', { force: true }); } catch {} }
  }
  const raw = id => { try { return fs.readFileSync(file(id), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; return ''; } };
  function places(id) {
    try { return new Map(Object.entries(JSON.parse(fs.readFileSync(file(id, '.for'), 'utf8')))); }
    catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e; return new Map(); }
  }
  const bind = (id, map) => write(file(id, '.for'), JSON.stringify(Object.fromEntries(map)));
  return {
    // A key without a place comes from 0.2.0, or was typed there after going back: it belongs to the address it has now.
    get(id, binding, strict) {
      try {
        const text = raw(id);
        if (!text || !binding) return '';
        const key = checked(text), map = places(id), mark = print(key);
        if (!map.has(mark)) { map.set(mark, binding); bind(id, map); }
        return map.get(mark) === binding ? key : '';
      } catch (e) { if (strict) throw e; return ''; }
    },
    async set(id, key, binding) {
      const text = checked(key);
      if (!binding) throw new Error('The key needs a service address.');
      try { await (locked ||= lock(folder)); } catch (e) { locked = null; throw new Error('The folder for keys could not be locked for others, so the key was not saved.'); }
      // The places first, the old key's too: stopped in between, the old key still goes only where it went before.
      const before = raw(id).trim(), old = before && print(before);
      const map = new Map(old ? [[old, places(id).get(old) ?? null]] : []);
      bind(id, map.set(print(text), binding));
      write(file(id), text);
    },
    drop(id) { fs.rmSync(file(id), { force: true }); fs.rmSync(file(id, '.for'), { force: true }); },
  };
}

const binding = (kind, address) => JSON.stringify([kind, address ?? null]);
module.exports = { keys, checked, binding };
