const fs = require('node:fs');
const path = require('node:path');
const mark = '…';

function caller(sessions, session) {
  if (!sessions || typeof session !== 'string' || !/^[a-f0-9-]{36}$/i.test(session)) return;
  const matches = [...sessions].filter(([, c]) => c.cliSessionId === session);
  if (matches.length !== 1) return;
  const [[id, chat]] = matches;
  if (!/^local_[\w-]+$/.test(id) || chat.isArchived || chat.backend?.kind !== 'local') return;
  return { id, chat };
}

function locate(root, session) {
  const files = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory())
    .map(d => path.join(root, d.name, session + '.jsonl')).filter(f => fs.existsSync(f));
  if (files.length === 1 && fs.lstatSync(files[0]).isFile()) return files[0];
}

const link = /^(?:id|ids|uuid|uuids|link|links|parent|parentUuid|logicalParentUuid)$|(?:Id|Ids|ID|IDs|Uuid|Uuids|UUID|UUIDs|_id|_uuid)$/;
const metadata = /^(?:type|name|toolName|tool_name|signature|model|command|cwd|url|encoding|format|language|mimeType|media_type|paths|filePaths)$|(?:path|filename|directory)$/i;
function image(value) { return value?.type === 'image' || value?.type === 'image_url'; }
function resultText(value, text, picture) {
  if (image(value)) return picture ? { type: 'text', text: picture() } : value;
  if (value?.type === 'base64' || value?.encoding === 'base64') return value;
  if (typeof value === 'string') return /^data:.*;base64,/i.test(value) ? value : text(value);
  if (value && typeof value === 'object') for (const key of Object.keys(value)) {
    if (!link.test(key) && !metadata.test(key) && !/image|base64|^data$/i.test(key)) value[key] = resultText(value[key], text, picture);
  }
  return value;
}
function remaining(value, pattern) {
  if (typeof value === 'string') return value.match(pattern)?.length || 0;
  if (!value || typeof value !== 'object') return 0;
  return Object.keys(value).reduce((n, key) => n + (link.test(key) ? 0 : remaining(value[key], pattern)), 0);
}

function plan(source, input, saved = new Map()) {
  if (!input || !['list', 'forget', 'restore'].includes(input.do)) throw Error('Unknown action');
  const restore = input.do === 'restore', originals = new Map(saved);
  const list = input.do === 'list', { words, ids } = input;
  if ((list || restore) && (words !== undefined || ids !== undefined)) throw Error('Unexpected selection');
  if (!list && !restore && (input.do !== 'forget' || !!words === !!ids || !Array.isArray(words || ids) ||
    !(words || ids).length || !(words || ids).every(s => typeof s === 'string' && s.trim()))) throw Error('Invalid selection');
  const phrases = words?.slice().sort((a, b) => b.length - a.length).map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const word = '[\\p{L}\\p{M}\\p{N}_]';
  const pattern = phrases && new RegExp(`(?<!${word})(?:${phrases.join('|')})(?!${word})`, 'giu');
  const lines = source.split(/(\r?\n)/), rows = [];
  for (let i = 0; i < lines.length; i += 2) {
    if (!lines[i] && i === lines.length - 1) break;
    const row = JSON.parse(lines[i]);
    if (row.isSidechain) continue;
    if (!restore && (row.subtype === 'compact_boundary' || row.isCompactSummary)) rows.length = 0;
    rows.push({ row, i });
  }
  let count = 0, total = 0, protectedMatches = 0;
  const pieces = [], seen = new Set();
  for (const { row, i } of rows) {
    const before = count, message = row.message, id = row.uuid;
    if (!message || !['assistant', 'user'].includes(row.type)) {
      if (pattern) protectedMatches += remaining(row, pattern);
      continue;
    }
    if (id && seen.has(id) && !list) throw Error('Ambiguous row');
    seen.add(id);
    const prior = saved.get(id);
    const matches = value => JSON.stringify(message.content) === JSON.stringify(value);
    const known = prior && (matches(prior.clean) || matches(prior.previous) || matches(prior.original));
    if (restore) {
      if (known) {
        originals.delete(id);
        if (matches(prior.original) && JSON.stringify(row.toolUseResult) === JSON.stringify(prior.result)) continue;
        message.content = prior.original;
        if (Object.hasOwn(prior, 'result')) row.toolUseResult = prior.result;
        lines[i] = JSON.stringify(row);
        count++;
      }
      continue;
    }
    let who = row.type, first = '', size = 0;
    const whole = ids?.includes(id);
    function picture() { count++; return mark; }
    function text(value, hidden = false) {
      if (typeof value !== 'string' || !value || value === mark) return value;
      size += Buffer.byteLength(value);
      if (!hidden && !first) first = value.trim().slice(0, 80);
      if (list) return value;
      if (whole) { count++; return mark; }
      return pattern ? value.replace(pattern, () => { count++; return mark; }) : value;
    }
    function blocks(content) {
      if (!Array.isArray(content)) return text(content);
      const kept = content.map(b => {
        if (!image(b)) return b;
        if (list) size += Buffer.byteLength(JSON.stringify(b));
        return whole ? { type: 'text', text: picture() } : b;
      }).filter(b => {
        if (b.type === 'thinking') return text(b.thinking, true) === b.thinking;
        if (b.type === 'text') b.text = text(b.text);
        if (b.type === 'tool_result') { who = 'tool'; b.content = blocks(b.content); }
        if (b.type === 'tool_use' && /^mcp__(plugin_)?forget__context$/.test(b.name) && Array.isArray(b.input?.words)) {
          b.input.words = b.input.words.map(s => text(s));
        }
        return true;
      });
      return kept.length || !content.length ? kept : [{ type: 'text', text: mark }];
    }
    message.content = blocks(message.content);
    if (!list && row.toolUseResult != null) row.toolUseResult = resultText(row.toolUseResult, text, whole && picture);
    if (pattern) protectedMatches += remaining(row, pattern);
    if (count !== before) {
      const original = JSON.parse(lines[i]), content = original.message.content;
      if (typeof id !== 'string' || !id || (prior && !known)) throw Error('Row changed');
      const copy = { original: prior ? prior.original : content, clean: message.content, previous: prior && content };
      if (Object.hasOwn(original, 'toolUseResult')) copy.result = prior?.result ?? original.toolUseResult;
      originals.set(id, copy);
      lines[i] = JSON.stringify(row);
    }
    total += size;
    if (size && id) pieces.push({ id, who, first, bytes: size });
  }
  return { count, protectedMatches, originals, output: lines.join(''), totalBytes: total, largest: pieces.sort((a, b) => b.bytes - a.bytes).slice(0, 8) };
}

function read(file) {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(file));
}

const suffix = '.venclave-forget.tmp', aside = /\.venclave-forget\.(\d+)-(\d+)\.old$/;   // the size of the old and of the edited file at the swap
function cleanup(root, folder) {
  for (const name of fs.readdirSync(folder)) {
    if (!/^[a-f0-9-]{36}\.json(?:\.venclave-forget\.tmp)?$/i.test(name)) continue;
    try {
      if (name.endsWith(suffix)) fs.rmSync(path.join(folder, name));
      else {
        const file = locate(root, name.slice(0, 36));
        if (!file) continue;
        fs.rmSync(file + suffix, { force: true });
        const folder = path.dirname(file), of = path.basename(file);
        for (const other of fs.readdirSync(folder)) if (other.startsWith(of) && aside.test(other)) carry(file, path.join(folder, other));
      }
    } catch {}
  }
}
function replace(file, data, check = () => true) {
  const temp = file + suffix, fd = fs.openSync(temp, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (!check()) throw Error('Transcript changed');
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
}
// The app adds a line for a new title or tag by itself. While it writes, Windows refuses the swap; one written just before is
// carried over. If that fails, the old file stays until the next start does it.
function carry(file, kept) {
  if (fs.statSync(file, { bigint: true }).ino !== fs.statSync(kept, { bigint: true }).ino) {
    const [, before, after] = aside.exec(kept), late = fs.readFileSync(kept).subarray(+before);
    if (late.length && !fs.readFileSync(file).subarray(+after).includes(late)) fs.appendFileSync(file, late);
  }
  fs.rmSync(kept);
}
function swap(file, data, size, check) {
  const kept = `${file}.venclave-forget.${size}-${Buffer.byteLength(data)}.old`;
  fs.linkSync(file, kept);
  try { replace(file, data, check); } catch (e) { fs.rmSync(kept, { force: true }); throw e; }
  try { carry(file, kept); } catch {}
}
function rewrite(file, input, store, ready) {
  const stat = () => fs.lstatSync(file, { bigint: true });
  const before = stat(), old = new Map(fs.existsSync(store) ? JSON.parse(read(store)) : []);
  const { count, output, originals } = plan(read(file), input, old);
  const save = () => originals.size ? replace(store, JSON.stringify([...originals])) : fs.rmSync(store, { force: true });
  if (count) {
    if (input.do === 'forget') save();
    swap(file, output, Number(before.size), () => {
      if (!ready()) return false;
      const after = stat();
      return before.size === after.size && before.mtimeNs === after.mtimeNs && before.ino === after.ino;
    });
    if (!read(file).startsWith(output)) throw Error('Verification failed');
  }
  if (input.do === 'restore' && old.size !== originals.size) save();
  return count;
}
module.exports = { caller, locate, read, plan, rewrite, cleanup };
