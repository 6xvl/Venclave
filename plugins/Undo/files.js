const fs = require('node:fs');
const path = require('node:path');

function parentOf(file, expected) {
  const parent = path.dirname(file);
  if (fs.realpathSync.native(parent) !== expected) throw new Error('the file’s folder changed');
  return parent;
}

function read(file, destination = false) {
  let stat;
  try { stat = fs.lstatSync(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('the path is not an unlinked regular file');
  if (destination && !(stat.mode & 0o222)) throw new Error('read-only file');
  return fs.readFileSync(file);
}

const folder = file => !!fs.lstatSync(file, { throwIfNoEntry: false })?.isDirectory();

// Only folders with no file in them go: rmdir refuses the others.
function clear(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) if (entry.isDirectory()) clear(path.join(dir, entry.name));
  fs.rmdirSync(dir);
}

const equal = (a, b) => a === null ? b === null : b !== null && a.equals(b);

const UV_FS_O_EXLOCK = 0x10000000;
const UV_FS_O_TEMPORARY = 0x40;

function exclusive(file) {
  // libuv's Windows UV_FS_O_EXLOCK opens without sharing, even with existing writers.
  let fd;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | UV_FS_O_EXLOCK); }
  catch (error) {
    if (error.code === 'EBUSY') throw new Error('open in another program');
    throw error;
  }
  fs.closeSync(fd);
}

function retire(moved, expected, data) {
  // Delete-on-close also fires on a crash before the first read. Pin that inode first.
  const name = `recovery-${require('node:crypto').randomUUID()}`;
  let guard = path.join(data, name);
  try { fs.linkSync(moved, guard); }
  catch (error) {
    if (error.code !== 'EXDEV') throw error;
    guard = path.join(path.dirname(moved), name);
    fs.linkSync(moved, guard);
  }
  let fd;
  try { fd = fs.openSync(moved, fs.constants.O_RDONLY | UV_FS_O_EXLOCK | UV_FS_O_TEMPORARY); }
  catch (error) {
    fs.unlinkSync(guard);
    if (error.code === 'EBUSY') throw new Error('open in another program; previous file kept');
    throw error;
  }
  let conflict;
  try {
    const actual = fs.readFileSync(fd);
    if (!equal(actual, expected)) {
      conflict = path.join(data, `conflict-${name}`);
      fs.writeFileSync(conflict, actual, { flag: 'wx', mode: 0o600, flush: true });
    }
  } catch (error) {
    return { moved: guard, warning: `recovery copy kept: ${error.message}` };
  } finally { fs.closeSync(fd); }
  try { fs.unlinkSync(guard); }
  catch (error) { return { moved: guard, warning: `recovery copy kept: ${error.message}` }; }
  return conflict ? { moved: conflict, warning: 'another writer changed the previous file; conflict copy saved' } : { moved: null };
}

function restore(file, expected, replacement, parent, record) {
  parentOf(file, parent);
  if (!equal(read(file, true), expected)) throw new Error('the file changed since this chat last edited it');
  const dir = fs.mkdtempSync(path.join(parent, '.venclave-undo-'));
  const staged = path.join(dir, 'new'), moved = path.join(dir, 'previous'), probe = path.join(dir, 'probe');
  let displaced = false, installed = false, keep = false;
  const putBack = () => {
    parentOf(file, parent);
    fs.linkSync(moved, file);
    fs.unlinkSync(moved);
    displaced = false;
  };
  try {
    fs.writeFileSync(staged, replacement ?? Buffer.alloc(0), { flag: 'wx' });
    try { fs.linkSync(staged, probe); }
    catch { throw new Error('this drive does not support the hard links needed for undo'); }
    fs.unlinkSync(probe);
    const data = record({ file, parent, moved });
    parentOf(file, parent);
    if (expected !== null) {
      try { fs.renameSync(file, moved); }
      catch (error) {
        if (error.code === 'EBUSY') throw new Error('open in another program');
        throw error;
      }
      displaced = true;
      if (process.platform === 'win32') exclusive(moved);
      if (!equal(read(moved, true), expected)) throw new Error('the file changed while undo was starting');
    }
    parentOf(file, parent);
    if (replacement !== null) fs.linkSync(staged, file);
    else if (fs.existsSync(file)) throw new Error('another writer recreated the file');
    installed = true;
    if (replacement !== null) fs.unlinkSync(staged);
    if (displaced) {
      if (process.platform !== 'win32') {
        keep = true;
        return { moved, warning: 'cannot exclude open writers; previous file kept' };
      }
      const result = retire(moved, expected, data || dir);
      keep = result.moved !== null && path.dirname(result.moved) === dir;
      return result;
    }
    return { moved: null };
  } catch (error) {
    if (displaced && !installed) {
      try { putBack(); }
      catch { keep = true; throw new Error(`${error.message}; left the current path untouched and kept the previous file at ${moved}`); }
    }
    if (installed && displaced) { keep = true; return { moved, warning: error.message }; }
    throw error;
  } finally {
    if (keep) fs.rmSync(staged, { force: true });
    else fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { equal, read, folder, clear, restore, parentOf };
