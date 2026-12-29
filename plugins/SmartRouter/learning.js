const fs = require('node:fs');
const { randomBytes } = require('node:crypto');
const settings = require('./plugin.json').settings;
const kinds = ['ui', 'code', 'debug', 'review', 'research', 'writing', 'plan'];
const ais = ['claude', 'codex'];
const sizes = ['toggle', 'small', 'medium', 'large'];
const outcomes = ['first_time', 'after_correction', 'failed'];
const halfLife = 30 * 86400000;
const read = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
function preference(kind, saved) {
  const spec = settings[kind];
  const value = spec.options.includes(saved?.[kind]) ? saved[kind] : spec.default;
  const [ai, strength] = value.toLowerCase().split(' — ');
  return { ai, strength };
}

// Fixed array slots encode AI, kind and size; each populated slot holds only time, effective count and quality sum.
const slot = (ai, kind, size) => (ais.indexOf(ai) * kinds.length + kinds.indexOf(kind)) * sizes.length + sizes.indexOf(size);
function history(file, now = Date.now()) {
  const rows = read(file);
  return Array.from({ length: ais.length * kinds.length * sizes.length }, (_, i) => {
    const row = Array.isArray(rows) && rows[i];
    if (!Array.isArray(row) || row.length !== 3 || !row.every(Number.isFinite)) return [now, 0, 0];
    const [at, count, total] = row;
    if (at < 0 || at > now || count < 0 || total < 0 || total > count) return [now, 0, 0];
    const decay = 2 ** (-(now - at) / halfLife);
    return [now, count * decay, total * decay];
  });
}
function evidence(rows, ai, kind, size) {
  const [, count, total] = rows?.[slot(ai, kind, size)] ?? [0, 0, 0];
  return (total - count / 2) / (count + 6);
}
function record(file, { ai, kind, size, outcome }, now) {
  if (!ais.includes(ai) || !kinds.includes(kind) || !sizes.includes(size) || !outcomes.includes(outcome)) return false;
  const lock = file + '.lock';
  const temp = `${file}.${process.pid}.${randomBytes(8).toString('hex')}.new`;
  const fd = fs.openSync(lock, 'wx', 0o600);
  try {
    const rows = history(file, now ?? Date.now()), row = rows[slot(ai, kind, size)];
    row[1]++;
    row[2] += [1, 0.5, 0][outcomes.indexOf(outcome)];
    fs.writeFileSync(temp, JSON.stringify(rows), { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
    return true;
  } finally {
    fs.closeSync(fd);
    try { fs.rmSync(temp, { force: true }); } finally { fs.unlinkSync(lock); }
  }
}
module.exports = { kinds, ais, sizes, outcomes, preference, history, evidence, record, read, halfLife };
