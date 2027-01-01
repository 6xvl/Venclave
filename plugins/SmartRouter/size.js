const { execFile } = require('node:child_process');
const path = require('node:path');
const { sizes } = require('./legacy');

// Files that mention the names a change touches: up to this many is that size, more is large.
const upTo = [1, 3, 15];
const sizeOf = files => sizes[upTo.findIndex(n => files <= n)] ?? 'large';
const bigger = (a, b) => sizes[Math.max(sizes.indexOf(a), sizes.indexOf(b))];

// How many files of a project mention any of the names; null when that can't be told.
function mentions(folder, names, timeout = 2000) {
  const words = names.filter(n => /^[^\r\n\0]{3,80}$/.test(n)).slice(0, 5);
  if (!words.length || !path.isAbsolute(folder) || /^[\\/]{2}/.test(folder)) return Promise.resolve(null);   // never reaches out to another computer
  // The folder's own Git settings may name a program to start, so that one is off.
  const args = ['-c', 'core.fsmonitor=false', '-C', folder, 'grep', '--no-recurse-submodules', '-lIFwz', '--untracked', ...words.flatMap(w => ['-e', w])];
  return new Promise(resolve => execFile('git', args, { timeout, windowsHide: true, maxBuffer: 4 << 20, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } }, (error, out) =>
    resolve(error && error.code !== 1 ? null : out.split('\0').length - 1)))
    .catch(() => null);   // a path Windows can't pass on throws at once
}

// The asked size is a guess from the words of a task. What the code says, or a try that failed, can only make it bigger.
async function measure({ size, job, folder, names = [], failed }, count = mentions) {
  if (!sizes.includes(size)) return { size, note: '' };
  const files = job !== 'read' && folder ? await count(folder, names) : null, notes = [];
  const real = files ? bigger(size, sizeOf(files)) : size;
  if (files) notes.push(`${files} ${files === 1 ? 'file mentions' : 'files mention'} it`);
  const grew = real === size ? '' : `Treat as ${real}, not ${size}: ${notes.join(', ')}. `;
  return { size: real, failed, note: `${grew}${failed ? 'The last try failed: take a stronger one. ' : ''}` };
}

module.exports = { measure, mentions, sizeOf };
