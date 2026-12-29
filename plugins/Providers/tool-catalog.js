const { recallName } = require('./catalog');
const { short } = require('./shapes/parts');

const core = new Set('Bash PowerShell Read Edit Write Glob Grep Agent AskUserQuestion Skill WebSearch TaskList TodoWrite'.split(' '));
const idOf = name => `toolu_ven_tool_${name}`;
const toolId = /^toolu_ven_tool_[\w-]{1,185}$/;

// `previous` and `active` are names in the order they were asked for. What a tool looks like always comes from this request.
function prepareTools(ask, previous = []) {
  const recall = ask.tools?.find(t => recallName.test(t.name));
  if (!recall) return { ask, active: previous, hidden: [], entries: [] };
  const fixed = [], definitions = new Map();
  for (const tool of ask.tools) {
    if (core.has(tool.name) || tool === recall || !toolId.test(idOf(tool.name))) fixed.push(tool);
    else definitions.set(tool.name, tool);
  }
  const active = new Set(previous);
  if (ask.tool_choice?.type === 'tool' && definitions.has(ask.tool_choice.name)) active.add(ask.tool_choice.name);
  for (const message of ask.messages) {
    if (message.role !== 'assistant' || !Array.isArray(message.content)) continue;
    for (const b of message.content) {
      if (b.type !== 'tool_use') continue;
      const name = b.name === recall.name && toolId.test(b.input?.id) ? b.input.id.slice('toolu_ven_tool_'.length) : b.name;
      if (definitions.has(name)) active.add(name);
    }
  }
  const listed = Array.from(definitions.values());
  if (!listed.length) return { ask, active: [...active], hidden: [], entries: [] };
  const text = `More tools (call ${recall.name} with id toolu_ven_tool_ followed by the exact tool name to load its full definition):\n` + listed.map(tool => {
    const line = (tool.description || '').trim().split(/[\r\n]/, 1)[0];
    return `- ${tool.name}${line ? ': ' + line.slice(0, 96) : ''}`;
  }).join('\n');
  const system = Array.isArray(ask.system) ? ask.system : typeof ask.system === 'string' ? [{ type: 'text', text: ask.system }] : [];
  const hidden = listed.filter(t => !active.has(t.name)).map(t => t.name);
  const entries = listed.map(tool => [idOf(tool.name), `Full tool definition:\n${JSON.stringify(tool)}\nCall ${tool.name} again with its inputs.`]);
  return { ask: { ...ask, system: [...system, { type: 'text', text }], tools: [...fixed, ...[...active].filter(name => definitions.has(name)).map(name => definitions.get(name))] }, active: [...active], recall: recall.name, hidden, entries };
}

function substitutions(hidden, sent = []) {
  const used = new Set(sent.flatMap(name => [name, short(name)]));
  return new Map(hidden.flatMap(name => [[name, name], [short(name), name]]).filter(([name]) => !used.has(name)));
}

function rewriteBlock(block, names, recall) {
  const name = block?.type === 'tool_use' && names.get(block.name);
  return name ? { ...block, name: recall, input: { id: idOf(name) } } : block;
}

async function* rewriteEvents(events, names, recall) {
  const replaced = new Set();
  for await (const event of events) {
    if (event.type === 'content_block_start') {
      const block = rewriteBlock(event.content_block, names, recall);
      if (block !== event.content_block) {
        replaced.add(event.index);
        yield { ...event, content_block: { ...block, input: {} } };
        yield { type: 'content_block_delta', index: event.index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } };
        continue;
      }
    }
    if (event.type === 'content_block_delta' && replaced.has(event.index)) continue;
    if (event.type === 'content_block_stop') replaced.delete(event.index);
    yield event;
  }
}
module.exports = { prepareTools, substitutions, rewriteBlock, rewriteEvents, toolId };
