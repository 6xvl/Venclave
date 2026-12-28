const path = require('node:path');
const fs = require('node:fs');
const { read, equal, parentOf } = require('./files');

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

function index(rows, session) {
  const own = row => row.sessionId === session && row.isSidechain !== true;
  const prompts = rows.filter(row => own(row) && row.type === 'user' && !row.toolUseResult && !row.isMeta && !row.isCompactSummary && !row.isVisibleInTranscriptOnly && (!row.origin || row.origin.kind === 'user') &&
    !/^<(task-notification|local-command-stdout|system-reminder|command-name)>/.test(typeof row.message?.content === 'string' ? row.message.content : row.message?.content?.[0]?.text || '') &&
    (typeof row.message?.content === 'string' || row.message?.content?.some?.(item => item.type === 'text' || item.type === 'image')));
  const snapshots = history(rows, session);
  const turns = prompts.map(p => ({ ...p, files: new Map() }));
  const byId = new Map(turns.map(t => [t.uuid, t]));
  for (const row of snapshots) {
    const turn = byId.get(row.messageId);
    if (!turn || !turn.cwd) continue;
    if (!row.isSnapshotUpdate) turn.available = true;
    for (const [name, backup] of Object.entries(row.snapshot.trackedFileBackups)) {
      const file = path.resolve(turn.cwd, name);
      if (!turn.files.has(file)) turn.files.set(file, backup);
    }
  }
  const tools = new Map();
  const edits = new Map();
  const typed = new Set(prompts);
  let turn;
  for (const row of rows) {
    if (!own(row)) continue;
    if (typed.has(row)) turn = byId.get(row.uuid);
    if (!turn) continue;
    const content = row.message?.content;
    if (!Array.isArray(content)) continue;
    if (row.type === 'assistant') {
      for (const item of content) if (item.type === 'tool_use' && ['Edit', 'Write', 'Delete'].includes(item.name)) tools.set(item.id, item);
    } else if (row.type === 'user') {
      for (const item of content) {
        const tool = item.type === 'tool_result' && tools.get(item.tool_use_id);
        if (!tool || item.is_error || typeof row.cwd !== 'string' || typeof tool.input?.file_path !== 'string') continue;
        const file = path.resolve(row.cwd, tool.input.file_path);
        const result = row.toolUseResult;
        const verified = result?.filePath === file && path.isAbsolute(file);
        if (!edits.has(file)) edits.set(file, []);
        edits.get(file).push({ verified, result, tool: tool.name, turn });
      }
    }
  }
  return { turns, edits };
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

function plan(rows, session, back, dir) {
  const { turns, edits } = index(rows, session);
  if (!turns.at(-back)?.available) throw new Error('No file checkpoint is available for that message in this chat.');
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
  return { changed, refused };
}

module.exports = { plan, index, destination };
