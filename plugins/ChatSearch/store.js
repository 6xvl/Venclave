// What was said in all chats, to be found by its words. The chat files stay as they are and are only read: the database has the
// words and where in a file each message is, not the text itself.
const fs = require('fs'), path = require('path');
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const { label, lengthOf } = require('./call-line');

const VERSION = 8, PIECE = 8 << 20, LONGEST = 64 << 20, TAIL = 64;
const SCHEMA = `
  CREATE TABLE files (id TEXT PRIMARY KEY NOT NULL, path TEXT NOT NULL UNIQUE, chat TEXT NOT NULL, done INTEGER NOT NULL, tail BLOB NOT NULL, stamp TEXT NOT NULL DEFAULT '');
  CREATE TABLE messages (id INTEGER PRIMARY KEY, file TEXT NOT NULL REFERENCES files(id), start INTEGER NOT NULL, size INTEGER NOT NULL, mine INTEGER NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX messages_file ON messages(file);
  CREATE VIRTUAL TABLE words USING fts5(text, content='', contentless_delete=1, tokenize="unicode61 remove_diacritics 2", prefix='2 3');
  CREATE INDEX files_chat ON files(chat);
  CREATE TABLE calls (
    file TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE, id TEXT NOT NULL,
    name TEXT, start INTEGER, size INTEGER, at INTEGER, call_digest BLOB,
    result INTEGER, result_size INTEGER, digest BLOB, length INTEGER, failed INTEGER,
    PRIMARY KEY (file, id)
  ) WITHOUT ROWID;
  CREATE INDEX calls_order ON calls(at DESC, file DESC, start DESC, id DESC) WHERE name IS NOT NULL;
  PRAGMA user_version = ${VERSION};`;

// The words a person or an AI wrote. Not what tools gave back, nor notes that programs put in between.
function textOf(row) {
  const late = row.attachment;   // typed while Claude was at work
  if (late && late.type === 'queued_command' && late.origin && late.origin.kind === 'human') row = { type: 'user', message: { content: late.prompt } };
  if (row.type !== 'user' && row.type !== 'assistant' || row.isMeta || row.isSidechain || row.isCompactSummary || !row.message) return '';
  const { content } = row.message;
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n') : '';
  return text.replace(/<(system-reminder|task-notification|local-command-stdout|command-message|command-name)>[\s\S]*?<\/\1>/g, '').trim();
}

const identity = stamp => stamp.split(':').slice(0, 3).join(':');
const hexPrefix = digest => Buffer.from(digest.subarray(0, 5)).toString('hex');
const wordsOf = asked => (String(asked).normalize('NFC').match(/[\p{L}\p{N}\p{M}]+/gu) || []).slice(0, 12);
const plain = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// The place of the first asked word, with some text around it.
function around(text, words) {
  const flat = text.replace(/\s+/g, ' '), wanted = words.map(plain);
  let at = 0, size = 0;
  for (const m of flat.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) if (wanted.some((w, i) => i === wanted.length - 1 ? plain(m[0]).startsWith(w) : plain(m[0]) === w)) { at = m.index; size = m[0].length; break; }
  const from = Math.max(0, at - 50);
  return { before: (from ? '…' : '') + flat.slice(from, at), hit: flat.slice(at, at + size), after: flat.slice(at + size, at + size + 140) };
}

class Store {
  constructor(file, root) {
    this.root = root;
    this.db = this.open(file);
    const q = sql => this.db.prepare(sql);
    this.sql = {
      files: q('SELECT id, path, done, tail, stamp FROM files'), add: q('INSERT INTO files (id, path, chat, done, tail) VALUES (?, ?, ?, 0, x\'\')'), done: q('UPDATE files SET done = ?, tail = ?, stamp = ? WHERE id = ?'),
      message: q('INSERT INTO messages (file, start, size, mine, at) VALUES (?, ?, ?, ?, ?)'), words: q('INSERT INTO words (rowid, text) VALUES (?, ?)'),
      unword: q('DELETE FROM words WHERE rowid IN (SELECT id FROM messages WHERE file = ?)'), unmessage: q('DELETE FROM messages WHERE file = ?'), unfile: q('DELETE FROM files WHERE id = ?'),
      uncall: q('DELETE FROM calls WHERE file = ?'),
      call: q(`INSERT INTO calls (file, id, name, start, size, at, call_digest) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(file, id) DO UPDATE SET name=excluded.name, start=excluded.start, size=excluded.size, at=excluded.at, call_digest=excluded.call_digest WHERE calls.start IS NULL`),
      result: q(`INSERT INTO calls (file, id, result, result_size, digest, length, failed) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(file, id) DO UPDATE SET result=excluded.result, result_size=excluded.result_size, digest=excluded.digest,
        length=excluded.length, failed=excluded.failed WHERE calls.result IS NULL`),
      calls: q(`SELECT f.chat, c.digest, c.id, c.name, c.at AS time, c.length, c.failed, f.path, f.done, f.stamp, c.start, c.size, c.call_digest, c.file FROM calls c INDEXED BY calls_order CROSS JOIN files f ON c.file = f.id
        WHERE c.file IN (SELECT id FROM files WHERE chat IN (SELECT value FROM json_each(?))) AND c.name IS NOT NULL
          AND (c.at, c.file, c.start, c.id) < (?, ?, ?, ?)
        ORDER BY c.at DESC, c.file DESC, c.start DESC, c.id DESC LIMIT ?`),
      edge: q(`SELECT f.path, f.stamp, c.start, c.size, c.call_digest FROM files f JOIN calls c ON c.file = f.id
        WHERE f.chat IN (SELECT value FROM json_each(?)) AND c.at = ? AND c.file = ? AND c.start = ? AND c.id = ?`),
      recall: q(`SELECT f.path, f.done, f.stamp, c.result, c.result_size, c.digest FROM files f JOIN calls c ON c.file = f.id
        WHERE f.chat IN (SELECT value FROM json_each(?)) AND c.id = ? AND c.name IS NOT NULL AND (? IS NULL OR c.file = ?)`),
      // With max(), SQLite takes the other columns from the row that has it.
      find: q(`SELECT f.path, f.chat, m.start, m.size, m.mine, max(m.at) AS at FROM words JOIN messages m ON m.id = words.rowid JOIN files f ON f.id = m.file
        WHERE words MATCH ? AND f.chat IN (SELECT value FROM json_each(?)) GROUP BY f.chat ORDER BY at DESC LIMIT ?`),
    };
  }
  // Nothing in it is worth saving: what is broken or of another version is made again from the chats.
  open(file) {
    for (let again = false; ; again = true) {
      let db;
      try {
        db = new DatabaseSync(file);
        db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 3000; PRAGMA secure_delete = ON;');
        const { user_version: version } = db.prepare('PRAGMA user_version').get();
        if (version === VERSION) return db;
        if (version || db.prepare('SELECT count(*) AS n FROM sqlite_master').get().n) throw new Error('another version');
        db.exec('BEGIN;' + SCHEMA + 'COMMIT;');
        return db;
      } catch (e) {
        try { db.close(); } catch {}
        if (again || !(e.message === 'another version' || [11, 26].includes(e.errcode & 255))) throw e;
        for (const end of ['', '-wal', '-shm']) fs.rmSync(file + end, { force: true });
      }
    }
  }
  within(work) {
    this.db.exec('BEGIN');
    try { work(); this.db.exec('COMMIT'); } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  forget(id, whole) {
    this.sql.unword.run(id); this.sql.unmessage.run(id); this.sql.uncall.run(id);
    if (whole) this.sql.unfile.run(id); else this.sql.done.run(0, Buffer.alloc(0), '', id);
  }

  // Brings the database up to the files. Gives way after every piece, so that a search in between doesn't wait.
  async refresh(rest = () => new Promise(setImmediate)) {
    const known = new Map(this.sql.files.all().map(f => [f.path, f])), found = [];
    const dirs = await fs.promises.readdir(this.root, { withFileTypes: true });
    for (const dir of dirs) if (dir.isDirectory()) {
      for (const name of await fs.promises.readdir(path.join(this.root, dir.name)).catch(() => [])) if (/^[0-9a-f-]{36}\.jsonl$/.test(name)) {
        const file = path.join(this.root, dir.name, name), stat = await fs.promises.stat(file).catch(() => null);
        if (stat?.isFile()) found.push({ file, size: stat.size, stamp: `${stat.dev}:${stat.ino}:${stat.birthtimeMs}:${stat.mtimeMs}:${stat.ctimeMs}`, at: stat.mtimeMs, chat: name.slice(0, -6) });
      }
    }
    const there = new Set(found.map(f => f.file));
    const gone = [...known].filter(([file]) => !there.has(file));
    for (const [, { id }] of gone) { this.within(() => this.forget(id, true)); await rest(); }
    // Until its parts are joined, the index still has the words of what was deleted.
    if (gone.length) this.db.exec("INSERT INTO words(words) VALUES('optimize'); PRAGMA wal_checkpoint(TRUNCATE);");
    found.sort((a, b) => b.at - a.at);
    for (const f of found) {
      const old = known.get(f.file);
      if (old && old.done === f.size && old.stamp === f.stamp) continue;
      try { await this.read(f, old, rest); } catch (e) { if (!['ENOENT', 'EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e; }
    }
  }
  async read({ file, chat, size: length, stamp }, old, rest) {
    const fd = fs.openSync(file, 'r');
    try {
      const bytes = (start, size) => { const b = Buffer.allocUnsafe(size); return b.subarray(0, fs.readSync(fd, b, 0, size, start)); };
      let id = old && old.id, done = old ? old.done : 0;
      // Files only grow. When what was read last isn't there any more, it is another file under the same name.
      const fingerprint = end => createHash('sha256').update(bytes(0, Math.min(end, TAIL)))
        .update(bytes(Math.max(0, end - TAIL), Math.min(end, TAIL))).digest();
      if (done && (done >= length || identity(old.stamp) !== identity(stamp) || !fingerprint(done).equals(Buffer.from(old.tail)))) { this.within(() => this.forget(id)); done = 0; }
      if (!id) { id = path.relative(this.root, file).split(path.sep).join('/'); this.sql.add.run(id, file, chat); }
      for (let size = PIECE; ;) {
        const piece = bytes(done, Math.min(size, Math.max(0, length - done))), end = piece.lastIndexOf(10) + 1;
        if (!end) {
          if (piece.length < size) return;           // the line is still being written
          if (size < LONGEST) { size *= 2; continue; }
        }
        const upto = end || piece.length;            // a line longer than that is left out, in parts that are no lines
        this.within(() => {
          for (let start = 0; start < end;) {
            const stop = piece.indexOf(10, start), line = piece.subarray(start, stop);
            this.line(id, line, done + start);
            start = stop + 1;
          }
          this.sql.done.run(done + upto, fingerprint(done + upto), stamp, id);
        });
        done += upto; size = PIECE;
        await rest();
      }
    } finally { fs.closeSync(fd); }
  }
  line(file, line, start) {
    let row; try { row = JSON.parse(line.toString()); } catch { return; }
    if ((row?.type === 'assistant' || row?.type === 'user') && Array.isArray(row.message?.content)) {
      let digest;
      for (const block of row.message.content) {
        if (block?.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
          digest ??= createHash('sha256').update(line).digest();
          this.sql.call.run(file, block.id, block.name, start, line.length, Date.parse(row.timestamp) || 0, digest);
        } else if (block?.type === 'tool_result' && typeof block.tool_use_id === 'string') {
          digest ??= createHash('sha256').update(line).digest();
          this.sql.result.run(file, block.tool_use_id, start, line.length, digest, lengthOf(block.content), Number(block.is_error === true));
        }
      }
    }
    const text = row && textOf(row);
    if (!text) return;
    const { lastInsertRowid } = this.sql.message.run(file, start, line.length, row.type === 'user' ? 1 : 0, Date.parse(row.timestamp) || 0);
    this.sql.words.run(lastInsertRowid, text);
  }

  // Those of `chats` that have all words, the last word also as a beginning. Those with the newest hit first.
  search(asked, chats, limit = 40) {
    const words = wordsOf(asked);
    if (!words.length || words.length === 1 && [...words[0]].length < 2) return [];
    const match = words.map((w, i) => `"${w}"` + (i === words.length - 1 ? '*' : '')).join(' ');
    return this.sql.find.all(match, JSON.stringify(chats), limit).map(({ path: file, start, size, ...hit }) => ({ ...hit, ...this.text(file, start, size, words) })).filter(h => h.hit);
  }
  calls(chats, { before = null, limit = 40 } = {}) {
    const selected = JSON.stringify(chats);
    let edge = [Number.MAX_SAFE_INTEGER, '', 0, ''];
    if (before !== null) {
      const cursor = JSON.parse(before);
      if (!Array.isArray(cursor) || cursor.length !== 6 || !Number.isSafeInteger(cursor[0]) || !Number.isSafeInteger(cursor[2]) ||
          ![1, 3, 4, 5].every(i => typeof cursor[i] === 'string')) throw new Error('Invalid calls cursor');
      edge = cursor.slice(0, 4);
      const row = this.sql.edge.get(selected, ...edge);
      if (!row?.call_digest || identity(row.stamp) !== cursor[4] || Buffer.from(row.call_digest).toString('hex') !== cursor[5] ||
          !this.readBlock(row, row.start, row.size, row.call_digest, b => b?.type === 'tool_use' && b.id === edge[3])) {
        return { calls: [], before: null, changed: true };
      }
    }
    limit = Math.max(0, Math.trunc(limit));
    if (!limit) return { calls: [], before: null };
    const rows = this.sql.calls.all(selected, ...edge, limit + 1);
    const more = rows.length > limit;
    if (more) rows.pop();
    const last = rows.at(-1);
    const calls = rows.map(({ id, digest, name, time, length, failed, start, size, call_digest, ...file }) => {
      const block = this.readBlock(file, start, size, call_digest, b => b?.type === 'tool_use' && b.id === id && b.name === name);
      return { id: digest ? JSON.stringify([file.file, id, hexPrefix(digest)]) : null, name, time, length, failed: Boolean(failed),
        line: block ? label(block, failed) : 'Call row changed or missing' };
    });
    return { calls, before: more ? JSON.stringify([last.time, last.file, last.start, last.id, identity(last.stamp), Buffer.from(last.call_digest).toString('hex')]) : null };
  }
  recall(chats, id, distinguishPending = false) {
    if (typeof id !== 'string') return null;
    let file = null, digest;
    if (id.startsWith('[')) {
      try {
        const key = JSON.parse(id);
        if (Array.isArray(key) && key.length === 3 && typeof key[0] === 'string' && typeof key[1] === 'string' && /^[a-f0-9]{10}$/.test(key[2])) [file, id, digest] = key;
      } catch {}
    }
    if (file !== null && !chats.includes(path.posix.basename(file, '.jsonl'))) return null;
    const hits = this.sql.recall.all(JSON.stringify(chats), id, file, file);
    if (file !== null) {
      const matching = hits.filter(hit => hit.digest && hexPrefix(hit.digest) === digest);
      for (const hit of matching) {
        const result = this.readResult(hit, id);
        if (result.ok) return result.value;
      }
      return { changed: true };
    }
    if (!hits.length) return null;
    if (hits.length === 1) return distinguishPending && hits[0].result === null ? { pending: true } : this.readResult(hits[0], id).value;
    let first, bytes;
    for (const hit of hits) {
      const result = this.readResult(hit, id);
      if (!result.ok) return { ambiguous: true };
      const current = JSON.stringify(result.value);
      if (bytes !== undefined && current !== bytes) return { ambiguous: true };
      if (bytes === undefined) { first = result.value; bytes = current; }
    }
    return first;
  }
  readResult(hit, id) {
    if (hit.result === null) return { value: null };
    const block = this.readBlock(hit, hit.result, hit.result_size, hit.digest, b => b?.type === 'tool_result' && b.tool_use_id === id);
    return block ? { ok: true, value: block.content ?? null } : { value: { changed: true } };
  }
  readBlock(file, start, size, digest, matches) {
    try {
      const fd = fs.openSync(file.path, 'r');
      try {
        const stat = fs.fstatSync(fd);
        if (!file.stamp.startsWith(`${stat.dev}:${stat.ino}:${stat.birthtimeMs}:`) || stat.size < (file.done ?? start + size)) return;
        const bytes = Buffer.allocUnsafe(size);
        if (fs.readSync(fd, bytes, 0, size, start) !== size || !createHash('sha256').update(bytes).digest().equals(digest)) return;
        const content = JSON.parse(bytes.toString()).message?.content;
        if (Array.isArray(content)) return content.find(matches);
      } finally { fs.closeSync(fd); }
    } catch {}
  }
  text(file, start, size, words) {
    try {
      const fd = fs.openSync(file, 'r');
      try { const b = Buffer.allocUnsafe(size); if (fs.readSync(fd, b, 0, size, start) !== size) return {}; return around(textOf(JSON.parse(b.toString())), words); } finally { fs.closeSync(fd); }
    } catch { return {}; }
  }
  close() { this.db.close(); }
}

module.exports = { Store };
