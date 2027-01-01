const fs = require('node:fs');
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const { plan, index, destination, untouched } = require('./plan');
const { pictured } = require('./commands');
const { idOf } = require('./pictures');
const { read, equal, restore, folder, clear } = require('./files');

function transcript(home, session) {
  const root = path.join(home, 'projects');
  const matches = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory())
    .map(d => path.join(root, d.name, session + '.jsonl')).filter(p => fs.existsSync(p));
  if (matches.length !== 1) throw new Error('No unique transcript for this chat.');
  return read(matches[0]).toString().split('\n').filter(Boolean).map(JSON.parse);
}

function counts(before, after) {
  if (before?.includes(0) || after?.includes(0)) return '(not text)';
  const lines = bytes => bytes?.toString().match(/[^\n]*\n|[^\n]+$/g) || [];
  const a = lines(before), b = lines(after), ends = new Map([[1, 0]]);
  if (!a.length || !b.length) return `+${b.length} -${a.length}`;
  // Furthest matching line on each diagonal after d insertions/deletions.
  for (let d = 0; d <= a.length + b.length; d++) {
    if (d > 2000) return '(many lines)';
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
      const room = entry.picture && current === null && (folder(file) || !folder(parent));   // made when it is applied, and looked at then
      if (!room) {
        if (entry.picture) untouched(file, parent, home, current, 'changed since undo');
        else destination(file, parent, home, edit?.turn.files.get(file), edit, current, 'changed since undo');
      }
      changed.push({ file, parent, current, old: decode(entry.before), picture: entry.picture });
    } catch (error) { refused.push({ file, reason: error.message }); }
  }
  return { changed, refused, entries };
}

const ending = no => `\nRead these files again before editing. Bash changes and conversation are not undone.${no ? ` Commands are not covered here: ${no}.` : ''}`;

function undo({ home, session, data, back, apply, redo, files = [], open = [] }) {
  const rows = transcript(home, session);
  const dir = path.join(data, session);
  const records = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => /^\d+\.json$/.test(n)).sort().map(n => path.join(dir, n)) : [];
  const latest = records.at(-1);
  const cwd = rows.findLast(row => row.cwd)?.cwd || home, names = files.length ? new Set(files.map(file => path.resolve(cwd, file).toLowerCase())) : undefined;
  const seen = pictured(data, session, open), no = seen.at(-1)?.no;
  let found;
  try { found = redo ? redoPlan(rows, session, latest, home) : plan(rows, session, back, path.join(home, 'file-history', session), seen, names, open.some(chat => chat.session === session)); }
  catch (error) { error.no = no; throw error; }
  const { entries, timestamp, notes = [] } = found, asked = item => !names || names.has(item.file.toLowerCase());
  const changed = found.changed.filter(asked), refused = found.refused.filter(asked);
  // What goes makes room for what comes.
  if (changed.some(item => item.picture)) changed.sort((a, b) => (a.old !== null) - (b.old !== null));
  const out = [], saved = [], restored = new Set(), undone = [];
  let kept;   // the record: all that will be undone is in it before the first file changes
  if (!apply && Number.isFinite(Date.parse(timestamp))) out.push(`Before the request at ${new Date(timestamp).toISOString()}`);
  const record = path.join(dir, `${Date.now()}.json`);
  const encode = bytes => bytes === null ? null : bytes.toString('base64');
  const full = changed.map(({ file, parent, current, old, picture }) => ({ file, parent, before: encode(current), after: encode(old), picture }));
  for (const [i, { file, parent, current, old, by, picture }] of changed.entries()) {
    try {
      const label = `${file} ${counts(current, old)}${old === null ? ' (remove)' : ''}${by ? ` [${by}]` : ''}`;
      if (!apply) { out.push('Would restore ' + label); continue; }
      const entry = full[i];
      if (picture) {
        if (current === null && folder(file)) clear(file);
        fs.mkdirSync(parent, { recursive: true });
        untouched(file, parent, home, current, 'changed since this request');
      }
      const result = restore(file, current, old, parent, () => {
        if (redo) {
          kept ||= new Map(JSON.parse(read(latest)).map(item => [item.file, item]));
          if (kept.get(file)?.after !== entry.before) throw new Error('redo copy changed');
          return dir;
        }
        if (!kept) {
          fs.mkdirSync(dir, { recursive: true });
          const bytes = Buffer.from(JSON.stringify(full));
          fs.writeFileSync(record + '.tmp', bytes, { mode: 0o600, flush: true });
          if (!equal(read(record + '.tmp'), bytes)) throw new Error('redo copy could not be verified');
          kept = true;
        }
        return dir;
      });
      restored.add(file);
      undone.push([path.join(parent, path.basename(file)), idOf(old)]);
      if (!redo) {
        saved.push(entry);
        if (saved.length === 1) fs.renameSync(record + '.tmp', record);
      }
      out.push('Restored ' + label + (result.warning ? `; ${result.warning}: ${result.moved}` : ''));
    } catch (error) {
      if (restored.has(file)) out.push(`Restored ${file} but could not commit redo record: ${error.message}`);
      else refused.push({ file, reason: error.message });
    }
  }
  if (saved.length && saved.length < full.length) {
    fs.writeFileSync(record + '.tmp', JSON.stringify(saved), { mode: 0o600, flush: true });
    fs.renameSync(record + '.tmp', record);
  } else if (kept && !saved.length) fs.rmSync(record + '.tmp', { force: true });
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
  out.push(...notes);
  const rest = redo || found.covered ? '\nRead these files again before editing. Conversation, ignored files, files over 2 MB or with keys, other git projects inside this one and anything outside it are not undone.' : ending(no || (seen.some(row => !row.no) ? 'there is no picture of this request' : undefined));
  return { text: (out.join('\n') || 'No matching file edits.') + rest, undone };
}

if (parentPort) {
  let answer;
  try { answer = undo(workerData); }
  catch (error) { answer = { text: (error instanceof SyntaxError ? 'Incomplete checkpoint or transcript.' : error.message) + ending(error.no) }; }
  parentPort.postMessage(answer);
}
