// OpenAI's Responses format. `ask` turns Claude Code's request into one, `answer` turns the reply's events back.
const { createHash } = require('node:crypto');
const { short, list, begin } = require('./parts');

const MARK = 'venclave:';   // reasoning goes through the chat as the signature of a thinking block

function part(block, said) {
  if (block.type === 'text') return { type: said ? 'output_text' : 'input_text', text: block.text };
  if (block.type === 'image') {
    const { source } = block;
    return { type: 'input_image', image_url: source.type === 'base64' ? `data:${source.media_type};base64,${source.data}` : source.url };
  }
  return { type: 'input_text', text: `[${block.type} left out: this model can't read it]` };
}

function item(block) {
  if (block.type === 'tool_use') return { type: 'function_call', call_id: block.id, name: short(block.name), arguments: JSON.stringify(block.input) };
  if (block.type === 'tool_result') {
    const output = list(block.content).map(b => part(b));
    if (block.is_error) output.unshift({ type: 'input_text', text: 'The tool failed:' });
    return { type: 'function_call_output', call_id: block.tool_use_id, output };
  }
  if (block.type === 'thinking' && String(block.signature).startsWith(MARK)) {
    return { type: 'reasoning', summary: [], encrypted_content: block.signature.slice(MARK.length) };
  }
  return null;
}

function ask(body, { chat, keeps }) {
  const input = [];
  for (const { role, content } of body.messages) {
    let open = null;
    for (const block of list(content)) {
      if (block.type === 'thinking' || block.type === 'redacted_thinking' || block.type.startsWith('tool_')) {
        const made = item(block);
        if (made) input.push(made);
        open = null;
      } else {
        if (!open) input.push(open = { type: 'message', role: role === 'system' ? 'developer' : role, content: [] });
        open.content.push(part(block, role === 'assistant'));
      }
    }
  }
  // Codex reads `instructions` anew with every call, but keeps the same words as the first message.
  const system = list(body.system).map(b => b.text).join('\n\n'), first = keeps && system;
  if (first) input.unshift({ type: 'message', role: 'developer', content: [{ type: 'input_text', text: system }] });
  // Not every request says which chat it is of, a helper's never does. How a talk starts stays the same and is its name.
  const name = keeps ? createHash('sha256').update(JSON.stringify([chat, system, input.find(i => i.role === 'user')])).digest('hex').slice(0, 32) : chat;
  const choice = body.tool_choice || { type: 'auto' }, effort = body.output_config && body.output_config.effort;
  return {
    model: body.model,
    instructions: first ? 'Follow the first developer message.' : system,
    input,
    tools: (body.tools || []).map(t => ({ type: 'function', name: short(t.name), description: t.description || '', parameters: t.input_schema, strict: false })),
    tool_choice: choice.type === 'tool' ? { type: 'function', name: short(choice.name) } : choice.type === 'any' ? 'required' : choice.type,
    reasoning: { ...(effort && { effort }), summary: 'auto' },
    include: ['reasoning.encrypted_content'],
    ...(name && { prompt_cache_key: name }),
    stream: true,
    store: false,
  };
}

// Takes the reply's events, yields Claude's.
async function* answer(events, body) {
  const names = new Map((body.tools || []).map(t => [short(t.name), t.name]));
  let index = -1, open = null, called = false, ended = null;
  const start = (type, block) => { open = type; return { type: 'content_block_start', index: ++index, content_block: block }; };
  const more = delta => ({ type: 'content_block_delta', index, delta });
  const stop = () => { open = null; return { type: 'content_block_stop', index }; };

  yield begin(body.model);
  for await (const e of events) {
    const made = e.item || {};
    if (e.type === 'response.output_text.delta' || e.type === 'response.refusal.delta') {
      if (open !== 'text') { if (open) yield stop(); yield start('text', { type: 'text', text: '' }); }
      yield more({ type: 'text_delta', text: e.delta });
    } else if (e.type === 'response.reasoning_summary_text.delta') {
      if (open !== 'thinking') { if (open) yield stop(); yield start('thinking', { type: 'thinking', thinking: '', signature: '' }); }
      yield more({ type: 'thinking_delta', thinking: e.delta });
    } else if (e.type === 'response.reasoning_summary_part.added' && open === 'thinking') {
      yield more({ type: 'thinking_delta', thinking: '\n\n' });
    } else if (e.type === 'response.output_item.done' && made.type === 'reasoning') {
      if (open !== 'thinking') { if (open) yield stop(); yield start('thinking', { type: 'thinking', thinking: '', signature: '' }); }
      yield more({ type: 'signature_delta', signature: MARK + (made.encrypted_content || '') });
      yield stop();
    } else if (e.type === 'response.output_item.done' && made.type === 'function_call') {
      if (open) yield stop();
      called = true;
      yield start('tool_use', { type: 'tool_use', id: made.call_id, name: names.get(made.name) || made.name, input: {} });
      yield more({ type: 'input_json_delta', partial_json: made.arguments || '{}' });
      yield stop();
    } else if (e.type === 'response.output_item.done' && open) {
      yield stop();
    } else if (e.type === 'response.completed' || e.type === 'response.incomplete') {
      ended = e.response;
    } else if (e.type === 'response.failed' || e.type === 'error') {
      const why = (e.response && e.response.error) || e.error || e;
      yield { type: 'error', error: { type: 'api_error', message: why.message || 'The model stopped with an error.' } };
      return;
    }
  }
  if (!ended) { yield { type: 'error', error: { type: 'api_error', message: 'The connection ended before the answer did.' } }; return; }
  if (open) yield stop();
  const usage = ended.usage || {}, cached = (usage.input_tokens_details && usage.input_tokens_details.cached_tokens) || 0;
  yield {
    type: 'message_delta',
    delta: { stop_reason: ended.status === 'incomplete' ? 'max_tokens' : called ? 'tool_use' : 'end_turn', stop_sequence: null },
    usage: { input_tokens: (usage.input_tokens || 0) - cached, cache_read_input_tokens: cached, cache_creation_input_tokens: 0, output_tokens: usage.output_tokens || 0 },
  };
  yield { type: 'message_stop' };
}

module.exports = { ask, answer };
