// OpenAI's older Chat Completions format, which most other services speak. `ask` turns Claude Code's request into one, `answer`
// turns the reply's events back.
const crypto = require('crypto');
const { asUser } = require('./messages');
const { short, list, begin } = require('./parts');

// Reasoning is kept as a thinking block. Some services want it back, but only their own and under the name they gave it.
const MARK = 'venclave-chat:', BACK = 'reasoning_content';
// Mistral takes only nine letters and digits as the id of a call, and the others take anything.
const callId = id => crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 9);
const words = blocks => blocks.map(b => b.type === 'text' ? b.text : `[${b.type} left out: this model can't read it]`).join('\n');
const picture = ({ source }) => ({ type: 'image_url', image_url: { url: source.type === 'base64' ? `data:${source.media_type};base64,${source.data}` : source.url } });

function said(blocks, provider) {
  const text = words(blocks.filter(b => b.type === 'text')), calls = blocks.filter(b => b.type === 'tool_use');
  const thought = blocks.filter(b => b.type === 'thinking' && b.signature === MARK + provider).map(b => b.thinking).join('');
  if (!text && !calls.length) return [];
  return [{ role: 'assistant', content: text || null, ...(thought && { [BACK]: thought }),
    ...(calls.length && { tool_calls: calls.map(c => ({ id: callId(c.id), type: 'function', function: { name: short(c.name), arguments: JSON.stringify(c.input) } })) }) }];
}

// The results of tools must follow the calls at once and can only be text, so pictures and words go behind all of them.
function asked(blocks) {
  const out = [], rest = [];
  for (const block of blocks) {
    if (block.type !== 'tool_result') { rest.push(block); continue; }
    const inside = list(block.content), pictures = inside.filter(b => b.type === 'image');
    const text = words(inside.filter(b => b.type !== 'image')) || (pictures.length ? 'The result is the picture below.' : 'No output.');
    out.push({ role: 'tool', tool_call_id: callId(block.tool_use_id), content: (block.is_error ? 'The tool failed: ' : '') + text });
    rest.push(...pictures);
  }
  if (rest.length) out.push({ role: 'user', content: rest.some(b => b.type === 'image') ? rest.map(b => b.type === 'image' ? picture(b) : { type: 'text', text: words([b]) }) : words(rest) });
  return out;
}

function ask(body, { provider, usage }) {
  const system = words(list(body.system)), choice = body.tool_choice;
  const messages = body.messages.map(asUser).flatMap(({ role, content }) => role === 'assistant' ? said(list(content), provider) : asked(list(content)));
  return {
    model: body.model,
    messages: system ? [{ role: 'system', content: system }, ...messages] : messages,
    ...(body.tools?.length && {
      tools: body.tools.map(t => ({ type: 'function', function: { name: short(t.name), description: t.description || '', parameters: t.input_schema } })),
      tool_choice: !choice ? 'auto' : choice.type === 'tool' ? { type: 'function', function: { name: short(choice.name) } } : choice.type === 'any' ? 'required' : choice.type,
    }),
    stream: true,
    ...(usage !== false && { stream_options: { include_usage: true } }),
  };
}

const failed = message => ({ type: 'error', error: { type: 'api_error', message } });
const plain = content => typeof content === 'string' ? content : list(content).map(p => p.text || '').join('');

const whole = text => { try { JSON.parse(text); return true; } catch (e) { return false; } };

// The parts of several calls can come mixed, and each goes on as a whole when the answer is complete. Not every service numbers
// its calls or gives them ids: then a part belongs to the latest one, until another name comes, or the same when that one is whole.
function gather(calls, { id, index, function: made = {} }) {
  const mine = calls.filter(c => index === undefined || c.index === index), latest = mine.at(-1);
  let call = id && mine.findLast(c => c.id === id);
  const next = !latest || (id && latest.id) || (made.name && latest.name && (made.name !== latest.name || whole(latest.text)));
  if (!call) { if (next) calls.push(call = { index, id, name: '', text: '' }); else call = latest; }
  call.id ||= id;
  call.name ||= made.name || '';
  if (made.arguments) call.text += typeof made.arguments === 'string' ? made.arguments : JSON.stringify(made.arguments);
}

// Takes the reply's events, yields Claude's.
async function* answer(events, body) {
  const names = new Map((body.tools || []).map(t => [short(t.name), t.name])), calls = [];
  let index = -1, open = null, why = null, usage = {}, sign = MARK;
  const stop = function* () {
    if (open === 'thinking') yield { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: sign } };
    if (open) yield { type: 'content_block_stop', index };
    open = null;
  };
  const write = function* (type, text) {
    if (open !== type) {
      yield* stop();
      open = type;
      yield { type: 'content_block_start', index: ++index, content_block: type === 'text' ? { type, text: '' } : { type, thinking: '', signature: '' } };
    }
    yield { type: 'content_block_delta', index, delta: type === 'text' ? { type: 'text_delta', text } : { type: 'thinking_delta', thinking: text } };
  };

  yield begin(body.model);
  try {
    for await (const e of events) {
      if (e.error || e.type === 'error') { yield failed((e.error && e.error.message) || e.message || 'The model stopped with an error.'); return; }
      if (e.usage) usage = e.usage;
      const choice = e.choices && e.choices[0];
      if (!choice) continue;
      const delta = choice.delta || {}, parts = Array.isArray(delta.content) ? delta.content : [];
      const thought = delta[BACK] || (typeof delta.reasoning === 'string' ? delta.reasoning : '') || parts.filter(p => p.type === 'thinking').map(p => plain(p.thinking)).join('');
      const text = (typeof delta.content === 'string' ? delta.content : parts.filter(p => p.type === 'text').map(p => p.text).join('')) || delta.refusal;
      if (delta[BACK]) sign = MARK + body.provider;
      if (thought) yield* write('thinking', thought);
      if (text) yield* write('text', text);
      for (const part of delta.tool_calls || []) gather(calls, part);
      if (choice.finish_reason) why = choice.finish_reason;
    }
  } catch (e) { why = null; }
  if (why === 'error') { yield failed('The model stopped with an error.'); return; }
  if (!why) { yield failed('The connection ended before the answer did.'); return; }
  yield* stop();
  const full = why === 'length' || why === 'model_length';
  let called = false;
  for (const call of calls) {
    const input = call.text.trim() || '{}';
    try { JSON.parse(input); } catch (e) {
      if (full) break;   // cut off with the answer
      yield failed(`The model called the tool ${call.name} in a way that can't be read.`);
      return;
    }
    called = true;
    // Claude takes no other characters in an id, should the chat go back to it.
    yield { type: 'content_block_start', index: ++index, content_block: { type: 'tool_use', id: String(call.id || 'call_' + crypto.randomUUID()).replace(/[^\w-]/g, '_'), name: names.get(call.name) || call.name, input: {} } };
    yield { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: input } };
    yield { type: 'content_block_stop', index };
  }
  const cached = (usage.prompt_tokens_details && usage.prompt_tokens_details.cached_tokens) || 0;
  yield {
    type: 'message_delta',
    delta: { stop_reason: called ? 'tool_use' : full ? 'max_tokens' : 'end_turn', stop_sequence: null },
    usage: { input_tokens: Math.max(0, (usage.prompt_tokens || 0) - cached), cache_read_input_tokens: cached, cache_creation_input_tokens: 0, output_tokens: usage.completion_tokens || 0 },
  };
  yield { type: 'message_stop' };
}

module.exports = { ask, answer };
