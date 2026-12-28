const { label, lengthOf } = require('../ChatSearch/call-line');

// Count dense text at 2.5 characters per token, plus structural overhead.
function tokens(value) {
  if (value == null) return 0;
  if (typeof value === 'string') return Math.ceil(value.length / 2.5) + Buffer.byteLength(value) - value.length;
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

function line(block, calls, last = false) {
  const id = block.tool_use_id;
  const detail = label(calls.get(id) || { name: 'Tool' });
  const tail = `${block.is_error ? ', failed' : ''}${last ? ', shortened' : ''}, ${lengthOf(block.content)} chars, recall ${id}]`;
  if (tail.length > 159) throw new RangeError(`Cannot fit a ${id.length}-character recall id in 160 characters.`);
  return `[${detail.slice(0, 159 - tail.length)}${tail}`;
}

function lean(message, calls) {
  if (!Array.isArray(message.content)) return message;
  const content = [];
  for (const block of message.content) {
    switch (block.type) {
      case 'thinking': case 'redacted_thinking': break;
      case 'image': content.push({ type: 'text', text: '[image omitted]' }); break;
      case 'tool_use': content.push({ ...block, input: short(block.input) }); break;
      case 'tool_result': content.push({ ...block, content: line(block, calls) }); break;
      default: content.push(block);
    }
  }
  return content.length ? { ...message, content } : null;
}

function measure(request, room) {
  if (!Number.isFinite(room) || room <= 0) throw new RangeError(`Invalid room: ${room}`);
  const result = { ...request, messages: [] };
  const messages = result.messages;
  const calls = new Map();
  let total = tokens(result), oldest = 0, cuts = 0;
  for (const message of request.messages) {
    const blocks = Array.isArray(message.content) ? message.content : [];
    for (const block of blocks) if (block.type === 'tool_use') calls.set(block.id, block);
    // Keep the assistant's signed thinking with the current tool exchange.
    const end = blocks.some(b => b.type === 'tool_result') ? messages.length - 1 : messages.length;
    messages.push(message);
    total += tokens(message);
    if (total < room * .85) continue;
    const before = total;
    while (oldest < end && total > room / 2) {
      const pair = messages[oldest].role === 'assistant' && oldest + 1 < end &&
        Array.isArray(messages[oldest + 1].content) && messages[oldest + 1].content.some(b => b.type === 'tool_result');
      const stop = oldest + (pair ? 2 : 1);
      while (oldest < stop) {
        const old = messages[oldest];
        const next = lean(old, calls);
        messages[oldest++] = next;
        total += tokens(next) - tokens(old);
      }
    }
    if (total !== before) cuts++;
  }
  if (total > room) {
    const last = messages.at(-1);
    const output = Array.isArray(last?.content) && last.content.findLast(b => b.type === 'tool_result');
    if (output) {
      const content = last.content.map(b => b === output ? { ...b, content: line(b, calls, true) } : b);
      const next = { ...last, content };
      total += tokens(next) - tokens(last);
      messages[messages.length - 1] = next;
    }
    if (total > room) throw new RangeError(`Keeping all words and the newest turn needs about ${total} tokens; room is ${room}.`);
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

function view(request, room) {
  return measure(request, room).request;
}

module.exports = { view, tokens, measure };
