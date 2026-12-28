const { label, lengthOf } = require('../ChatSearch/call-line');

function textTokens(text) {
  let count = 0, run = 0, previous = -2, encoded = 0, upper = 0, digits = 0, start = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = text.charCodeAt(i);
    const letter = (c | 32) >= 97 && (c | 32) <= 122;
    const kind = letter ? 4 : c >= 48 && c <= 57 ? 3 : 0;
    // A long unbroken word can be random letters, a hash or base64.
    if (kind || c === 43 || c === 47) {
      if (!encoded) start = count;
      encoded++;
      if (letter && c <= 90) upper++;
      if (kind === 3) digits++;
    } else {
      if (encoded > 20 && digits < encoded) {
        const rate = upper > encoded / 5 ? .8 : digits ? .65 : .56;
        count = Math.max(count, start + encoded * rate);
      }
      encoded = upper = digits = 0;
    }
    if (i === text.length) break;
    if (kind) {
      if (kind !== previous) run = 0;
      if (run++ % kind === 0) count += letter && run > 1 ? .8 : 1;
    } else if (c === 32) {
      if (previous === -1) count += .1;
    } else {
      // Common syntax such as JSON delimiters often shares a token.
      const joined = previous === 0 && '\n\r,.:;()[]{}=><!&|?+-*/%\'"`'.includes(text[i]);
      count += joined ? .15 : 1;
    }
    previous = c === 32 ? -1 : kind;
  }
  return Math.ceil(count);
}

function tokens(value) {
  if (value == null) return 0;
  if (typeof value === 'string') return textTokens(value);
  if (typeof value !== 'object') return String(value).length;
  if (Array.isArray(value)) return value.reduce((n, item) => n + tokens(item), 0);
  if (value.type === 'image' && value.source) return 2000;
  let size = 3;
  for (const key of Object.keys(value)) size += 2 + tokens(key) + tokens(value[key]);
  return size;
}

function short(input) {
  if (typeof input === 'string' && input.length > 160) return `[${input.length} characters]`;
  if (Array.isArray(input)) return input.map(short);
  if (!input || typeof input !== 'object') return input;
  return Object.fromEntries(Object.entries(input).map(([key, value]) => [key, short(value)]));
}

function resultWords(block, name, recall) {
  const parts = typeof block.content === 'string' ? [block.content] :
    (block.content || []).filter(b => b.type === 'text').map(b => b.text);
  if (name === 'AskUserQuestion') return parts;
  const text = parts.join('\n');
  const refusal = block.is_error && /^(?:The user doesn't want to (?:proceed with this tool use|take this action right now)\.|User rejected tool use\b)/.test(text);
  if ((refusal || name === 'Agent' || name === 'Task') && tokens(parts) <= 2000) return parts;

  // Only a trailing annotation belongs to Claude Code. A copied log can look identical.
  if (!text.endsWith('</system-reminder>') && !text.trimEnd().endsWith('</system-reminder>') &&
      !text.includes('The user sent a new message while you were working:')) return [];
  const marker = /^(?:<system-reminder>\r?\n)?The user sent a new message while you were working:\r?\n/gm;
  let start = text.length;
  for (const match of text.matchAll(marker)) start = match.index;
  let end = text.slice(0, start).trimEnd();
  while (end.endsWith('</system-reminder>')) {
    const index = end.lastIndexOf('<system-reminder>');
    if (index < 0 || (index && end[index - 1] !== '\n') || tokens(text.slice(index)) > 2000) break;
    start = index;
    end = end.slice(0, index).trimEnd();
  }
  const suffix = text.slice(start);
  if (!suffix) return [];
  return [tokens(suffix) <= 2000 ? suffix : `${suffix.slice(0, 2000)}\n[cut here${recall ? ', recall has the rest' : ''}]`];
}

function abbreviated(block, calls, recall, last = false) {
  const id = block.tool_use_id;
  const detail = label(calls.get(id) || { name: 'Tool' });
  const tail = `${block.is_error ? ', failed' : ''}${last ? ', shortened' : ''}, ${lengthOf(block.content)} chars, ${recall ? 'recall ' : ''}${id}]`;
  if (tail.length > 159) throw new RangeError(`Cannot fit a ${id.length}-character recall id in 160 characters.`);
  const line = `[${detail.slice(0, 159 - tail.length)}${tail}`;
  const words = resultWords(block, calls.get(id)?.name, recall);
  return { ...block, content: [line, ...words].join('\n') };
}

function lean(message, calls, recall) {
  if (!Array.isArray(message.content)) return message;
  const content = [];
  for (const block of message.content) {
    switch (block.type) {
      case 'thinking': case 'redacted_thinking': break;
      case 'image': content.push({ type: 'text', text: '[image omitted]' }); break;
      case 'tool_use': content.push({ ...block, input: short(block.input) }); break;
      case 'tool_result': content.push(abbreviated(block, calls, recall)); break;
      default: content.push(block);
    }
  }
  return content.length ? { ...message, content } : null;
}

// Only entered after the old view has exhausted every cut. Keep the original
// last exchange, not the emergency abbreviation attempted by measure().
function compact(request, messages, sizes, room, recall, base) {
  const source = request.messages;
  const header = 'Earlier chat data, made by code. ' +
    (recall ? 'Use recall(id) for exact output. ' : 'Recall is unavailable. ') +
    'Goals and decisions may be missing.\n';
  const heading = { role: 'user', content: header };
  const available = room - base - tokens(heading) - 2;
  const refuse = needed => { throw Object.assign(new RangeError(
    `Keeping the newest turn needs about ${needed} tokens; room is ${room}.`), { needed }); };
  const last = source.findLastIndex(m => m.role === 'user');
  if (last < 0) refuse(base + tokens(source));
  let active = last;
  const results = m => Array.isArray(m.content) && m.content.some(b => b.type === 'tool_result');
  // Parallel results may occupy separate user blocks followed by fresh text.
  while (active && source[active - 1].role === 'user' && results(source[active - 1])) active--;
  if (results(source[active])) {
    while (active && source[active - 1].role === 'assistant') active--;
    if (source[active].role !== 'assistant') throw new Error('Missing active tool call');
  }
  const live = source.slice(active);
  const free = available - tokens(live);
  if (!active || free < 10) refuse(room + Math.max(1, 10 - free));

  // Align the dropped prefix to fixed token intervals from the beginning,
  // not from the moving end. A growing tail spends the slack between cuts.
  const budget = Math.min(Math.floor((room - base) / 4), free);
  const step = Math.max(1, Math.floor((room - base) / 5));
  let history = 0;
  for (let i = 0; i < active; i++) history += sizes[i];
  const drop = Math.ceil((history + budget - free) / step) * step;
  let cut = 0, removed = 0;
  while (cut < active) {
    removed += sizes[cut++];
    if (removed >= drop && source[cut - 1].role === 'user' && !results(source[cut])) break;
  }
  const { brief } = require('./brief');
  heading.content += brief({ messages: source.slice(0, cut) }, budget);
  const tail = messages.slice(cut, active).filter(Boolean).concat(live);
  const packed = [heading];
  const blocks = m => typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content;
  for (const m of tail) {
    const prev = packed.at(-1);
    if (prev.role !== m.role) packed.push(m);
    else packed[packed.length-1] = { ...prev, content: [...blocks(prev), ...blocks(m)] };
  }
  const needed = base + tokens(packed);
  if (needed > room) refuse(needed);
  return { packed, needed };
}

function measure(request, room, { recall = true, onCut } = {}) {
  if (!Number.isFinite(room) || room <= 0) throw new RangeError(`Invalid room: ${room}`);
  const result = { ...request, messages: [] };
  const messages = result.messages;
  const calls = new Map();
  const sizes = [];
  const base = tokens(result);
  let total = base, oldest = 0, cuts = 0, leanSize = base;
  // Every surviving role/content envelope costs at least eleven, even
  // without its content. Thinking-only messages may vanish altogether.
  let floor = base;
  if (request.messages.length * 11 > room - base) {
    for (const m of request.messages) {
      if (typeof m.content === 'string' || m.content.some(b => b.type !== 'thinking' && b.type !== 'redacted_thinking')) floor += 11;
      if (floor > room) break;
    }
  }
  const finish = () => {
    const { packed, needed } = compact(request, messages, sizes, room, recall, base);
    result.messages = packed;
    onCut?.(Math.max(total, leanSize), needed);
    cuts++;
  };
  for (const message of request.messages) {
    const blocks = Array.isArray(message.content) ? message.content : [];
    for (const block of blocks) if (block.type === 'tool_use') calls.set(block.id, block);
    // Keep the assistant's signed thinking with the current tool exchange.
    const end = blocks.some(b => b.type === 'tool_result') ? messages.length - 1 : messages.length;
    // Once the immutable lean prefix exceeds room, every later pass must
    // reach its end. Never size raw history that can no longer be sent.
    if (floor > room || leanSize > room) {
      while (oldest < end) {
        const next = lean(messages[oldest], calls, recall);
        messages[oldest] = next;
        sizes[oldest] = tokens(next);
        leanSize += sizes[oldest++];
      }
      messages.push(message);
      continue;
    }
    messages.push(message);
    sizes.push(tokens(message));
    total += sizes.at(-1);
    if (total < room * .85) continue;
    const before = total;
    while (oldest < end && total > room / 2) {
      const pair = messages[oldest].role === 'assistant' && oldest + 1 < end &&
        Array.isArray(messages[oldest + 1].content) && messages[oldest + 1].content.some(b => b.type === 'tool_result');
      const stop = oldest + (pair ? 2 : 1);
      while (oldest < stop) {
        const old = messages[oldest];
        const next = lean(old, calls, recall);
        const size = next === old ? sizes[oldest] : tokens(next);
        leanSize += size;
        total += size - sizes[oldest];
        sizes[oldest] = size;
        messages[oldest++] = next;
      }
    }
    if (total !== before) { cuts++; onCut?.(before, total); }
  }
  if (!oldest && floor <= room && total < room * .85) return { request, cuts };
  if (floor > room || leanSize > room) finish();
  else if (total > room) {
    const before = total, last = messages.at(-1);
    if (Array.isArray(last?.content)) {
      const content = last.content.slice();
      const outputs = content.filter(b => b.type === 'tool_result').map(block => ({ block, size: tokens(block) }));
      for (const { block, size } of outputs.sort((a, b) => b.size - a.size)) {
        const next = abbreviated(block, calls, recall, true);
        const saved = size - tokens(next);
        if (saved <= 0) continue;
        content[content.indexOf(block)] = next;
        total -= saved;
        if (total <= room) break;
      }
      messages[messages.length - 1] = { ...last, content };
    }
    if (total < before) onCut?.(before, total);
    if (total > room) finish();
  }
  // Keep the earliest breakpoints so appending a mark cannot invalidate the prefix.
  let marks = request.cache_control ? 1 : 0;
  function limit(block) {
    if (!block.cache_control || ++marks <= 4) return block;
    const { cache_control, ...rest } = block;
    return rest;
  }
  for (const key of ['tools', 'system']) if (Array.isArray(result[key])) result[key] = result[key].map(limit);
  result.messages = result.messages.filter(Boolean).map(m => Array.isArray(m.content) ? { ...m, content: m.content.map(limit) } : m);
  return { request: result, cuts };
}

function view(request, room, options) {
  return measure(request, room, options).request;
}

module.exports = { view, tokens, measure };
