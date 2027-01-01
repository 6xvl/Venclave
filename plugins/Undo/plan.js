const path = require('node:path');
const fs = require('node:fs');
const { read, equal, parentOf } = require('./files');
const { counts, commandPlan } = require('./commands');

function expected(result, tool) {
  if (!result || result.userModified) return undefined;
  if (tool === 'Delete' && result.type === 'delete') return null;
  if (tool === 'Write' && typeof result.content === 'string') return Buffer.from(result.content);
  if (tool !== 'Edit' || typeof result.originalFile !== 'string' || typeof result.oldString !== 'string' || typeof result.newString !== 'string' || !result.oldString) return undefined;
  const { originalFile, oldString, newString, replaceAll } = result;
  if (!originalFile.includes(oldString)) return undefined;
  if (replaceAll) return Buffer.from(originalFile.replaceAll(oldString, () => newString));
  if (originalFile.indexOf(oldString) !== originalFile.lastIndexOf(oldString)) return undefined;
  return Buffer.from(originalFile.replace(oldString, () => newString));
}

function history(rows, session) {
  const snapshots = [];
  for (const row of rows) {
    if (row.sessionId && row.sessionId !== session) continue;
    if (row.type === 'file-history-snapshot' && row.snapshot?.trackedFileBackups) snapshots.push(row);
    // Recent engines record a newly tracked file separately from the prompt snapshot.
    if (row.type === 'file-history-delta' && row.backup && typeof row.trackingPath === 'string') {
      const base = snapshots.findLast(s => s.messageId === row.snapshotMessageId);
      const files = base?.snapshot.trackedFileBackups;
      if (files && !Object.hasOwn(files, row.trackingPath)) Object.defineProperty(files, row.trackingPath, { value: row.backup, enumerable: true });
    }
  }
  return snapshots;
}

function destination(file, parent, home, checkpoint, edit, current, reason) {
  if (!edit?.verified) throw new Error('no matching full path in this chat’s edit result');
  if (!checkpoint || checkpoint.realParentDir !== parent) throw new Error('missing or changed checkpoint folder');
  untouched(file, parent, home, current, reason);
}

function untouched(file, parent, home, current, reason) {
  parentOf(file, parent);
  const dest = path.join(parent, path.basename(file)).toLowerCase();
  for (const dir of ['projects', 'file-history']) {
    const folder = path.join(home, dir);
    if (fs.existsSync(folder) && dest.startsWith(fs.realpathSync.native(folder).toLowerCase() + path.sep)) throw new Error('protected Claude history');
  }
  if (!equal(read(file, true), current)) throw new Error(reason);
}

function copy(dir, { backupFileName: name }) {
  if (name === null) return null;
  if (typeof name !== 'string' || !/^[\w@.-]+$/.test(name) || name === '.' || name === '..') throw new Error('invalid backup name');
  const old = read(path.join(dir, name));
  if (old === null) throw new Error('checkpoint copy is missing');
  return old;
}

// The app marks what it writes itself. Its text says nothing: a user can type the same. In doubt it is a request, so undo goes back less.
function typed(row) {
  return !row.isMeta && !row.isCompactSummary && !row.isVisibleInTranscriptOnly && row.promptSource !== 'system' &&
    !['peer', 'task-notification'].includes(row.origin?.kind);
}

const QUIET = /^(Read|Glob|Grep|LS|LSP|WebFetch|WebSearch|ToolSearch|TodoWrite|Task(Create|Get|List|Update|Output)|mcp__(plugin_)?undo__undo)$/;
function index(rows, session, pictures = [], working = false) {
  const turns = [], byId = new Map(), byTool = new Map(), tools = new Map(), edits = new Map();
  let turn, request;
  for (const row of rows) {
    if (row.sessionId !== session || row.isSidechain) continue;
    const parts = row.message?.content;
    if (row.type === 'user' && !row.toolUseResult && !(Array.isArray(parts) && parts.some(p => p.type === 'tool_result'))) {
      if (typed(row)) request = { timestamp: row.timestamp, files: new Map() };
      turn = request || { timestamp: row.timestamp, files: new Map() };
      if (turn !== turns.at(-1)) turns.push(turn);
      if (row.uuid) byId.set(row.uuid, { turn, cwd: row.cwd });
    }
    if (!turn) continue;
    const content = row.message?.content;
    if (!Array.isArray(content)) continue;
    if (row.type === 'assistant') {
      for (const item of content) if (item.type === 'tool_use') {
        byTool.set(item.id, turn);
        if (turn && !QUIET.test(item.name)) turn.acted = true;
        if (['Edit', 'Write', 'Delete'].includes(item.name)) tools.set(item.id, item);
      }
    } else if (row.type === 'user') {
      for (const item of content) {
        const tool = item.type === 'tool_result' && tools.get(item.tool_use_id);
        if (!tool || item.is_error || typeof row.cwd !== 'string' || typeof tool.input?.file_path !== 'string') continue;
        const file = path.resolve(row.cwd, tool.input.file_path);
        const result = row.toolUseResult;
        const verified = result?.filePath === file && path.isAbsolute(file);
        turn.edited = true;
        if (!edits.has(file)) edits.set(file, []);
        edits.get(file).push({ verified, result, tool: tool.name, turn });
      }
    }
  }
  for (const row of history(rows, session)) {
    const owner = byId.get(row.messageId);
    if (!owner?.cwd) continue;
    const { turn, cwd } = owner;
    if (!row.isSnapshotUpdate) turn.available = true;
    for (const [name, backup] of Object.entries(row.snapshot.trackedFileBackups)) {
      const file = path.resolve(cwd, name);
      if (!turn.files.has(file)) turn.files.set(file, backup);
    }
  }
  // What helpers did after the request had its answer belongs to the request before it.
  let owner;
  for (const row of pictures) {
    owner = row.ids.map(id => byTool.get(id)).find(Boolean) || owner;
    if (!owner) continue;
    if (row.no) { owner.no = true; continue; }
    (owner.pictures ||= []).push(row);
    owner.edited ||= counts(row);
  }
  // One whose picture is missing counts too: an older request must not go in its place.
  const first = turns.findIndex(t => t.pictures);
  if (first >= 0) for (const t of turns.slice(first + 1, working ? -1 : undefined)) if (t.acted && !t.pictures) t.edited = t.no = true;
  return { turns: turns.filter(t => t.edited), edits };
}

function diskBytes(bytes, before) {
  // The engine reports LF even when it preserves CRLF on disk.
  if (before?.includes('\r\n') && !/(?<!\r)\n/.test(before.toString()) && bytes && !bytes.includes('\r\n')) {
    return Buffer.from(bytes.toString().replaceAll('\n', '\r\n'));
  }
  return bytes;
}

function chain(file, turns, edits, dir) {
  const selected = new Set(turns);
  const steps = edits.filter(edit => selected.has(edit.turn));
  if (!steps.length) throw new Error('no matching edit in this chat');
  const backup = turns.find(t => t.files.has(file))?.files.get(file);
  if (typeof backup?.realParentDir !== 'string') throw new Error('no verified checkpoint for this path');
  const parent = backup.realParentDir, old = copy(dir, backup);
  let current = old, previous;
  for (const edit of steps) {
    const { turn, result, tool, verified } = edit;
    if (!verified) throw new Error('no matching full path in this chat’s edit result');
    const checkpoint = turn.files.get(file);
    if (checkpoint?.realParentDir !== parent) throw new Error('missing or changed checkpoint folder');
    if (turn !== previous && checkpoint !== backup && !equal(copy(dir, checkpoint), current)) throw new Error('file changed between edits');
    const original = result.originalFile;
    if (original !== null && typeof original !== 'string') throw new Error('cannot verify the file before this edit');
    if (!equal(original === null ? null : diskBytes(Buffer.from(original), current), current)) throw new Error('file changed between edits');
    const after = expected(result, tool);
    if (after === undefined) throw new Error('cannot verify this chat’s edit');
    current = diskBytes(after, current);
    previous = turn;
  }
  destination(file, parent, path.resolve(dir, '..', '..'), previous.files.get(file), steps.at(-1), current, 'current file differs from this chat’s last edit');
  return { file, parent, current, old };
}

function plan(rows, session, back, dir, pictures, names, working) {
  const { turns, edits } = index(rows, session, pictures, working);
  const first = turns.at(-back);
  if (!first?.available && !first?.pictures) throw new Error('No file checkpoint is available for that message in this chat.');
  const selected = turns.slice(-back);
  const files = new Set(selected.flatMap(turn => [...turn.files.keys()]));
  for (const [file, steps] of edits) if (selected.includes(steps.at(-1).turn)) files.add(file);
  const changed = [], refused = [];
  for (const file of files) {
    const steps = edits.get(file) || [];
    if (steps.length && !selected.includes(steps.at(-1).turn)) continue;
    try {
      const item = chain(file, selected, steps, dir);
      if (!equal(item.current, item.old)) changed.push(item);
    } catch (error) {
      let reason = error.message;
      if (reason.includes('between edits')) {
        for (let n = back - 1; n > 0; n--) {
          if (!selected.at(-n).available) continue;
          try {
            const item = chain(file, selected.slice(-n), steps, dir);
            if (!equal(item.current, item.old)) { reason += `; back: ${n} would work`; break; }
          } catch { /* Only suggest a verified range. */ }
        }
      }
      refused.push({ file, reason });
    }
  }
  // Where the pictures are sure they go further back: to before the commands of the request too. Else it is what the checkpoints say.
  const seen = commandPlan(selected, names, (file, parent, current, reason) => untouched(file, parent, path.resolve(dir, '..', '..'), current, reason)), sure = new Set(seen.changed.map(item => item.file.toLowerCase()));
  const known = new Set([...changed, ...refused].map(item => item.file.toLowerCase()));
  const keep = item => !sure.has(item.file.toLowerCase());
  return {
    changed: [...changed.filter(keep).map(item => ({ ...item, by: 'Claude’s tool' })), ...seen.changed],
    refused: [...refused.filter(keep), ...seen.left.filter(item => !known.has(item.file.toLowerCase()))],
    timestamp: selected[0].timestamp, notes: seen.notes, covered: selected.every(turn => turn.pictures && !turn.no),
  };
}

module.exports = { plan, index, destination, untouched };
