// The keys typed in the Providers tab, one file each, in a folder that only this Windows user can open.
const fs = require('fs'), path = require('path');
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

function keys(folder) {
  let locked;
  const file = id => path.join(folder, id + '.key');
  return {
    get(id) { try { return fs.readFileSync(file(id), 'utf8'); } catch (e) { return ''; } },
    async set(id, key) {
      const text = checked(key);
      try { await (locked ||= lock(folder)); } catch (e) { locked = null; throw new Error('The folder for keys could not be locked for others, so the key was not saved.'); }
      fs.writeFileSync(file(id) + '.new', text, { mode: 0o600 });
      fs.renameSync(file(id) + '.new', file(id));
    },
    drop(id) { fs.rmSync(file(id), { force: true }); },
  };
}

module.exports = { keys, checked };
