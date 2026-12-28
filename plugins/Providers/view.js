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

function measure(request, room, { recall = true, onCut } = {}) {
  if (!Number.isFinite(room) || room <= 0) throw new RangeError(`Invalid room: ${room}`);
  const result = { ...request, messages: [] };
  const messages = result.messages;
  const calls = new Map();
  const sizes = [];
  let total = tokens(result), oldest = 0, cuts = 0;
  for (const message of request.messages) {
    const blocks = Array.isArray(message.content) ? message.content : [];
    for (const block of blocks) if (block.type === 'tool_use') calls.set(block.id, block);
    // Keep the assistant's signed thinking with the current tool exchange.
    const end = blocks.some(b => b.type === 'tool_result') ? messages.length - 1 : messages.length;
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
        total += tokens(next) - sizes[oldest];
        messages[oldest++] = next;
      }
    }
    if (total !== before) { cuts++; onCut?.(before, total); }
  }
  if (!oldest && total < room * .85) return { request, cuts };
  if (total > room) {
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
    if (total > room) throw Object.assign(new RangeError(`Keeping all words and the newest turn needs about ${total} tokens; room is ${room}.`), { needed: total });
  }
  // Keep the earliest breakpoints so appending a mark cannot invalidate the prefix.
  let marks = request.cache_control ? 1 : 0;
  function limit(block) {
    if (!block.cache_control || ++marks <= 4) return block;
    const { cache_control, ...rest } = block;
    return rest;
  }
  for (const key of ['tools', 'system']) if (Array.isArray(result[key])) result[key] = result[key].map(limit);
  result.messages = messages.filter(Boolean).map(m => Array.isArray(m.content) ? { ...m, content: m.content.map(limit) } : m);
  return { request: result, cuts };
}

function view(request, room, options) {
  return measure(request, room, options).request;
}

module.exports = { view, tokens, measure };
