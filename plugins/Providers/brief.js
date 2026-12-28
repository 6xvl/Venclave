const { tokens } = require('./view');

// One physical line per record, even for terminal output or Unicode line breaks.
function quote(value) {
  return JSON.stringify(value).replace(/[<>\u0085\u2028-\u202e\u2066-\u2069]/g,
    c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

function errorLine(content) {
  const text = typeof content === 'string' ? content : (content || []).map(b => b.text).join('\n');
  const lines = text.replace(/\x1b\[[\d;]*m/g, '').split(/[\r\n]+/).map(s => s.trim()).filter(Boolean);
  const zeroErrors = /^(?:found\s+)?(?:0 errors?(?:\(s\))?|\d+ warnings?)(?:[,; ]+(?:0 errors?(?:\(s\))?|\d+ warnings?))*[.!]?$/i;
  const diagnostic = /\b(?:\w*error\w*|exception|\w+Exception|segmentation fault|panic|killed|aborted|traceback|fatal|failed|failure|denied|not found|cannot|invalid|unexpected|missing|no such file)\b/i;
  // A count of zero is good news, wherever it stands in the line.
  const zero = /\b0 (?:errors?(?:\(s\))?|failures?|failed)\b|\b(?:errors?|failures?|failed)\s*[:=]\s*0(?=\s*(?:[,;.!)]|$))/gi;
  const candidates = lines.filter(s => !zeroErrors.test(s) && !/^the tool failed:$/i.test(s) &&
    /[^\s,;.!()]/.test(s.replace(zero, '').replace(/\bwarnings?\s*[:=]\s*0\b/gi, '')));
  return candidates.find(s => diagnostic.test(s.replace(zero, ''))) ||
    candidates.find(s => !/^(?:exit (?:code|status)[: ]+\d+|the tool failed:|stderr:)$/i.test(s)) || candidates[0] || '';
}

const important = /\b(?:no|not|never|only|must|don['’]t|stop|instead|wrong|actually|limit|avoid|without|correction|keep|do not|at most|rather|incorrect)\b|(?:^|\s)(?:لا|فقط|ممنوع|بدلا|خطأ)(?:\s|$)/i;
const wrapper = /<(system-reminder|task-notification|local-command-stdout|local-command-caveat|command-name)>(?:(?!<\/?\1>)[\s\S])*?<\/\1>/g;

function userText(m, blocks, omitted) {
  const parts = [];
  let unclear = false;
  for (const b of blocks) {
    if (b.type !== 'text') continue;
    if (m.isMeta || m.isCompactSummary) { omitted.app++; continue; }
    let text = b.text;
    // Only standalone wrappers at the edges. A quoted example inside prose is not metadata.
    for (const match of m.origin?.kind === 'human' ? [] : b.text.matchAll(wrapper)) {
      const tag = match[0];
      if (text === tag || (text.startsWith(tag) && /^\r?\n/.test(text.slice(tag.length)))) {
        text = text.slice(tag.length).replace(/^\r?\n/, '');
      } else if (text.endsWith(tag) && /\n$/.test(text.slice(0, -tag.length))) {
        text = text.slice(0, -tag.length).replace(/\r?\n$/, '');
      } else continue;
      omitted.app++;
    }
    if (!text) continue;
    if (/<\/?[\w-][^<>]*>|^\s*(?:\[(?:system|notification|hook)|(?:pretooluse|posttooluse|userpromptsubmit|stop) hook|This session is being continued from a previous conversation)/i.test(text)) unclear = true;
    parts.push(text);
  }
  const text = parts.join('\n');
  if (text.trim()) return { text, unclear };
}

function brief(request, budget) {
  const groups = { User: [], Reported: [], Unclear: [], Changed: [], Read: [], Failed: [], Worked: [] };
  const calls = new Map(), files = new Map();
  const distinct = new Map();
  let first, report;
  const omitted = { repeats: 0, app: 0, other: 0, results: 0, olderFiles: 0 };
  for (const m of request.messages || []) {
    const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content || [];
    if (m.role === 'user') {
      const row = userText(m, blocks, omitted);
      if (row) {
        if (report) groups.Reported.push({ text: report });
        report = undefined;
        if (!row.unclear) first ??= row.text;
        if (distinct.delete(row.text)) omitted.repeats++;
        distinct.set(row.text, row);
      }
    }
    const reply = [];
    for (const b of blocks) {
      if (m.role === 'assistant' && b.type === 'text') {
        reply.push(b.text);
      } else if (m.role === 'assistant' && b.type === 'tool_use') {
        calls.set(b.id, b);
      } else if (m.role === 'user' && b.type === 'text') {
        continue;
      } else if (m.role === 'user' && b.type === 'tool_result') {
        omitted.results++;
        const id = b.tool_use_id, call = calls.get(id);
        if (!call) continue;
        calls.delete(id);
        const { name, input = {} } = call;
        const parts = typeof b.content === 'string' ? [b.content] : (b.content || []).map(x => x.text || '');
        for (const part of parts) {
          const index = part.lastIndexOf('The user sent a new message while you were working:');
          if (name === 'AskUserQuestion' || (b.is_error && /^(?:The user doesn't want to|User rejected tool use)/.test(part))) {
            groups.Unclear.push({ text: part, id });
          } else if (index >= 0) groups.Unclear.push({ text: part.slice(index), id });
        }
        const path = input.file_path || input.notebook_path;
        if (!b.is_error && path && /^(Read|Edit|Write|MultiEdit|NotebookEdit)$/.test(name)) {
          const key = /^[a-z]:[\\/]/i.test(path) ? path.replaceAll('\\', '/').toLowerCase() : path;
          const prev = files.get(key);
          if (prev) omitted.olderFiles++;
          files.delete(key);
          files.set(key, { text: path, id, changed: name !== 'Read' || prev?.changed });
        } else if (/^(Bash|PowerShell|Shell)$/i.test(name) && input.command) {
          groups[b.is_error ? 'Failed' : 'Worked'].push({ text: input.command, id,
            error: b.is_error ? errorLine(b.content) : '' });
        } else omitted.other++;
      } else omitted.other++;
    }
    const text = reply.join('\n');
    if (text.trim()) report = text;
  }
  for (const row of distinct.values()) groups[row.unclear ? 'Unclear' : 'User'].push(row);
  omitted.other += calls.size;
  for (const file of files.values()) groups[file.changed ? 'Changed' : 'Read'].push(file);
  for (const [name, rows] of Object.entries(groups)) {
    rows.reverse();
    omitted[name] = rows.length;
  }
  const users = groups.User;
  const protectedRows = users.filter((r,i) => i < 10 || r.text === first);
  const older = users.filter(r => !protectedRows.includes(r));
  const ranked = older.filter(r => important.test(r.text)).concat(older.filter(r => !important.test(r.text)));
  omitted.cut = protectedRows.length + Number(groups.Reported.length > 0);
  const footer = () => 'Omitted: ' + (Object.entries(omitted).filter(([,n]) => n).map(([k,n]) => `${k}=${n}`).join(' ') || 'none');
  // Reserve the longest counts before packing. Results count raw outputs replaced by records.
  let room = Math.floor(budget) - tokens(footer()) - 2;
  omitted.cut = 0;
  if (room < 0) {
    const count = Object.values(omitted).reduce((a,b) => a+b, 0);
    return [footer(), `Omitted: ${count} items`, `Omitted ${count}`, `-${count}`, ''].find(s => tokens(s) <= budget) || '';
  }
  for (const row of protectedRows) {
    row.full = `User: ${quote(row.text)}\n`;
    row.cost = tokens(row.full);
  }
  const fullCost = protectedRows.reduce((n,r) => n + r.cost, 0);
  if (fullCost > room) {
    omitted.User -= protectedRows.length;
    const complete = protectedRows.map(r => r.full).join('') + footer();
    if (tokens(complete) <= budget) return complete;
    omitted.User += protectedRows.length;
  }
  function keep(row, limit) {
    if (row.cost <= limit) {
      row.line = row.full;
      omitted.User--;
    } else {
      row.line = excerpt('User', row.text, limit);
      if (row.line) omitted.cut++;
    }
    room -= tokens(row.line);
  }
  const original = protectedRows.find(r => r.text === first);
  const reserve = original && original !== users[0] ? Math.min(original.cost, Math.floor(room / 5)) : 0;
  for (const row of protectedRows) {
    if (row === original && reserve) continue;
    const limit = room - reserve;
    keep(row, limit);
    if (row.cost > limit) break;
  }
  if (original && reserve) keep(original, room);
  function take(name, rows, allowance) {
    let left = Math.min(room, allowance);
    for (const row of rows) {
      if (left < 4) break;
      if (row.line) continue;
      const recall = row.id ? ` recall ${quote(row.id)}` : '';
      const error = row.error ? ` error-data=${quote(row.error)}` : '';
      const render = text => `${name}: ${quote(text)}${error}${recall}\n`;
      const line = render(row.text), cost = tokens(line);
      if (cost > left) continue;
      row.line = line;
      omitted[name]--;
      left -= cost;
      room -= cost;
    }
  }
  let reportRoom = Math.min(room, Math.floor(budget * 3 / 8));
  for (const row of groups.Reported) {
    if (reportRoom < 4) break;
    const line = `Reported: ${quote(row.text)}\n`;
    const cost = tokens(line);
    if (cost > reportRoom) {
      row.line = excerpt('Reported', row.text, reportRoom);
      if (!row.line) continue;
      omitted.Reported--;
      omitted.cut++;
      room -= tokens(row.line);
      break;
    }
    row.line = line;
    omitted.Reported--;
    reportRoom -= cost;
    room -= cost;
  }
  // Protect a share for changed paths and failures even when words alone overflow.
  const share = Math.floor(room / 5);
  if (ranked.length) take('User', ranked, room - share * [groups.Changed, groups.Failed].filter(g => g.length).length);
  take('Changed', groups.Changed, groups.Failed.length ? Math.max(share, room - share) : room);
  take('Failed', groups.Failed, room);
  take('User', ranked, room);
  take('Unclear', groups.Unclear, room);
  take('Read', groups.Read, room);
  take('Worked', groups.Worked, room);

  const lines = Object.values(groups).flatMap(rows => rows.map(r => r.line || '')).join('');
  return lines + footer();
}

// Preserve both ends without splitting combining sequences or emoji.
function excerpt(name, text, room) {
  const segments = new Intl.Segmenter('en').segment(text);
  let best = '', lo = 1, hi = Math.min(Math.floor(text.length / 2), room * 6);
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const left = segments.containing(mid - 1);
    const right = segments.containing(text.length - mid);
    const end = left.index + left.segment.length;
    const line = `${name}: ${quote(text.slice(0,end))} [cut] ${quote(text.slice(right.index))}\n`;
    if (end < right.index && tokens(line) <= room) {
      best = line;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

module.exports = { brief };
