const fs = require('node:fs');
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const { plan, index, destination } = require('./plan');
const { read, equal, restore } = require('./files');

function transcript(home, session) {
  const root = path.join(home, 'projects');
  const matches = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory())
    .map(d => path.join(root, d.name, session + '.jsonl')).filter(p => fs.existsSync(p));
  if (matches.length !== 1) throw new Error('No unique transcript for this chat.');
  return read(matches[0]).toString().split('\n').filter(Boolean).map(JSON.parse);
}

function counts(before, after) {
  const lines = bytes => bytes?.toString().match(/[^\n]*\n|[^\n]+$/g) || [];
  const a = lines(before), b = lines(after), ends = new Map([[1, 0]]);
  if (!a.length || !b.length) return `+${b.length} -${a.length}`;
  // Furthest matching line on each diagonal after d insertions/deletions.
  for (let d = 0; d <= a.length + b.length; d++) {
    for (let k = -Math.min(d, 2 * b.length - d); k <= Math.min(d, 2 * a.length - d); k += 2) {
      let x = Math.max((ends.get(k - 1) ?? -Infinity) + 1, ends.get(k + 1) ?? -Infinity);
      let y = x - k;
      while (x < a.length && y < b.length && a[x] === b[y]) { x++; y++; }
      if (x >= a.length && y >= b.length) return `+${(d - k) / 2} -${(d + k) / 2}`;
      ends.set(k, x);
    }
  }
}

function redoPlan(rows, session, record, home) {
  if (!record) throw new Error('No undo to redo.');
  const { edits } = index(rows, session);
  const changed = [], refused = [];
  const entries = JSON.parse(read(record));
  for (const entry of entries) {
    const { file, parent } = entry;
    try {
      const edit = edits.get(file)?.at(-1);
      const decode = text => text === null ? null : Buffer.from(text, 'base64');
      const current = decode(entry.after);
      destination(file, parent, home, edit?.turn.files.get(file), edit, current, 'changed since undo');
      changed.push({ file, parent, current, old: decode(entry.before) });
    } catch (error) { refused.push({ file, reason: error.message }); }
  }
  return { changed, refused, entries };
}

function undo({ home, session, data, back, apply, redo }) {
  const rows = transcript(home, session);
  const dir = path.join(data, session);
  const records = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => /^\d+\.json$/.test(n)).sort().map(n => path.join(dir, n)) : [];
  const latest = records.at(-1);
  const { changed, refused, entries, timestamp } = redo ? redoPlan(rows, session, latest, home) : plan(rows, session, back, path.join(home, 'file-history', session));
  const out = [], saved = [], restored = new Set();
  if (!apply && Number.isFinite(Date.parse(timestamp))) out.push(`Before the request at ${new Date(timestamp).toISOString()}`);
  const record = path.join(dir, `${Date.now()}.json`);
  const encode = bytes => bytes === null ? null : bytes.toString('base64');
  for (const { file, parent, current, old } of changed) {
    try {
      const label = `${file} ${counts(current, old)}${old === null ? ' (remove)' : ''}`;
      if (!apply) { out.push('Would restore ' + label); continue; }
      const entry = { file, parent, before: encode(current), after: encode(old) };
      const result = restore(file, current, old, parent, () => {
        if (redo) {
          const saved = JSON.parse(read(latest)).find(item => item.file === file);
          if (saved?.after !== entry.before) throw new Error('redo copy changed');
          return dir;
        }
        fs.mkdirSync(dir, { recursive: true });
        const bytes = Buffer.from(JSON.stringify([...saved, entry]));
        fs.writeFileSync(record + '.tmp', bytes, { flag: 'wx', mode: 0o600, flush: true });
        if (!equal(read(record + '.tmp'), bytes)) throw new Error('redo copy could not be verified');
        return dir;
      });
      restored.add(file);
      if (!redo) {
        saved.push(entry);
        fs.renameSync(record + '.tmp', record);
      }
      out.push('Restored ' + label + (result.warning ? `; ${result.warning}: ${result.moved}` : ''));
    } catch (error) {
      if (restored.has(file)) out.push(`Restored ${file} but could not commit redo record: ${error.message}`);
      else refused.push({ file, reason: error.message });
      if (!redo && apply) fs.rmSync(record + '.tmp', { force: true });
    }
  }
  if (saved.length) for (const old of records.slice(0, -4)) fs.unlinkSync(old);
  if (redo && restored.size) {
    const left = entries.filter(entry => !restored.has(entry.file));
    if (!left.length) fs.unlinkSync(latest);
    else {
      fs.writeFileSync(record + '.tmp', JSON.stringify(left), { flag: 'wx', mode: 0o600, flush: true });
      fs.renameSync(record + '.tmp', latest);
    }
  }
  for (const { file, reason } of refused) out.push(`Refused ${file}: ${reason}`);
  return out.join('\n') || 'No matching file edits.';
}

if (parentPort) {
  let text;
  try { text = undo(workerData); }
  catch (error) { text = error instanceof SyntaxError ? 'Incomplete checkpoint or transcript.' : error.message; }
  parentPort.postMessage(text + '\nRead these files again before editing. Bash changes and conversation are not undone.');
}
