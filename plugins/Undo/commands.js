// What the pictures say about some requests: which files a command or a helper changed, and which of those can go back.
// A file goes back only when its last write falls in the time of a tool of this chat. Any other writer is the person, another
// program or another chat: such a file is named and stays, unless it is asked for by name.
const fs = require('node:fs');
const path = require('node:path');
const { read, folder } = require('./files');
const { blobs, idOf, inside } = require('./pictures');

const SLACK = 20;   // ms
const during = (time, { from, to }) => time >= from - SLACK && time <= to + SLACK;
const BOTH = 'another chat worked here at the same time and can have changed it; name it in `files` to include it';
const UNSURE = 'changed while something worked in the background, which may not have been the one; name it in `files` to include it';
const OTHER = 'not changed by a tool of this chat; name it in `files` to include it';

function judge(row, change, others) {
  const file = path.join(row.top, change.path).toLowerCase();
  if (change.why) return { why: change.why, fixed: true };
  const edits = row.windows.filter(tool => tool.file === file), commands = row.windows.filter(tool => !tool.file && !tool.undo);
  const claude = edits.length ? 'Claude’s tool' : '';
  const rivals = time => others.some(other => other.windows.some(tool => (!tool.file || tool.file === file) && (time === undefined
    ? commands.some(own => own.from <= tool.to && tool.from <= own.to) : during(time, tool))));
  // Another chat can have written it before this one did: it edited it, or ran commands since the request began and met the change.
  const shared = time => others.some(other => {
    const met = other.more || other.undid?.includes(file) || other.changes?.some(it => path.join(other.top, it.path).toLowerCase() === file);
    return other.windows.some(tool => (tool.file ? tool.file === file : met) && tool.to >= row.at - SLACK && tool.from <= time + SLACK);
  });
  const by = commands => [claude, commands && 'a command'].filter(Boolean).join(' and ');
  if (!change.now) {
    if (edits.some(tool => tool.gone)) return { by: claude };
    if (!commands.length) return { why: OTHER };
    return rivals() ? { why: BOTH, ours: true } : commands.some(tool => tool.sure) ? { by: by(true) } : { why: UNSURE, ours: true };
  }
  // A moved or unpacked file can have an old time. That it was moved counts then.
  const time = change.wrote >= row.at - SLACK ? change.wrote : change.moved;
  // What an edit found there has to be from this chat too, or from before the request.
  for (const edit of edits) if (edit.found >= row.at && !row.windows.some(tool => tool !== edit && (tool.undo ? row.undid?.includes(file) : !tool.file || tool.file === file) && tool.sure && during(edit.found, tool))) return { why: OTHER };
  if (shared(time)) return { why: BOTH, ours: true };
  if (edits.some(tool => during(time, tool))) return { by: by(edits.some(edit => edit.found >= row.at && commands.some(tool => during(edit.found, tool)))) };
  const own = commands.filter(tool => during(time, tool));
  if (!own.length) return { why: OTHER };
  if (rivals(time)) return { why: BOTH, ours: true };
  return own.some(tool => tool.sure) ? { by: by(true) } : { why: UNSURE, ours: true };
}

// This chat's rows with a verdict for each change. `open`: chats that are at work now.
function pictured(data, session, open) {
  let text;
  try { text = fs.readFileSync(path.join(data, 'pictures', 'turns.jsonl'), 'utf8'); } catch { return []; }
  const rows = text.split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
  const busy = open.filter(other => other.session !== session).map(other => ({ ...other, to: Infinity, windows: [{ from: other.at, to: Infinity }] }));
  return rows.filter(row => row.session === session).map(row => {
    if (row.no) return row;
    const others = [...rows, ...busy].filter(other => other.session !== session && other.windows && other.at <= row.to && other.to >= row.at && (inside(row.top, other.top) || inside(other.top, row.top)));
    return { ...row, changes: row.changes.map(change => ({ ...change, ...judge(row, change, others) })) };
  });
}
// One that was not fully seen counts: going to an older request instead would surprise.
const counts = row => !!row.more || !!row.short || !!row.changes?.some(change => change.by || change.ours);

// `turns` oldest first, each with its `pictures`. `check` throws when a file is not as it has to be. The files as they have to be now and as they were, or why they stay.
function commandPlan(turns, names, check) {
  const files = new Map(), notes = new Set();
  for (const turn of turns) for (const row of turn.pictures || []) {
    if (row.more) notes.add(`A request changed ${row.more} files at once. That is too many, so only Claude’s own edits of it go back.`);
    if (row.short) notes.add('A tool began before the picture was done, so this may not be all that the request changed.');
    for (const change of row.changes || []) {
      const file = path.join(row.top, change.path), known = files.get(file);
      if (!known) files.set(file, { ...change, file, top: row.top, dir: row.dir });
      else {
        if (known.now !== change.was) known.why ||= 'changed between these requests', known.fixed = true;
        known.now = change.now;
        if (change.why) { known.why ||= change.why; known.fixed ||= change.fixed; }
        if (change.by && known.by && !known.by.includes(change.by)) known.by = 'Claude’s tool and a command';
      }
    }
  }
  const changed = [], left = [], need = new Map();
  for (const item of files.values()) {
    const { file, was, now, top, dir, fixed } = item;
    try {
      if (item.why && (fixed || !names?.has(file.toLowerCase()))) throw new Error(item.why);
      if (was === now) continue;
      const parent = path.join(top, path.dirname(item.path)), there = fs.existsSync(path.dirname(file));
      const room = !now && folder(file), current = there && !room ? read(file, true) : null;
      if (idOf(current) !== now) throw new Error('changed since this request');
      if (there && !room) check(file, parent, current, 'changed since this request');
      const entry = { file, parent, current, old: null, by: item.by || 'not known by whom', picture: true };
      if (was) { entry.was = was; if (!need.has(dir)) need.set(dir, []); need.get(dir).push(entry); }
      changed.push(entry);
    } catch (error) { left.push({ file, reason: error.message }); }
  }
  for (const [dir, entries] of need) {
    const found = blobs(dir, entries.map(entry => entry.was));
    for (const entry of entries) entry.old = found.get(entry.was) ?? null;
  }
  const lost = changed.filter(entry => entry.was && entry.old === null);
  for (const { file } of lost) left.push({ file, reason: 'its old copy is gone' });
  return { changed: changed.filter(entry => !lost.includes(entry)), left, notes: [...notes] };
}

module.exports = { pictured, counts, commandPlan };
