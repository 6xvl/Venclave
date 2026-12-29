const assert = require('node:assert/strict');
const captured = require('./fixtures/lean-chat.json');
const { plain } = require('../plugins/Providers/router');
const { tokens } = require('../plugins/Providers/view');

const text = text => ({ type: 'text', text });
const reminder = body => text(`<system-reminder>\n${body}\n</system-reminder>`);
const list = (prefix, count) => Array.from({ length: count }, (_, i) =>
  `- ${prefix}-${i}: Handles sample workspace tasks. ${'Provides examples for routine workspace operations. '.repeat(24).trimEnd()}`).join('\n');
const parts = {
  system: [text('x-anthropic-billing-header: synthetic'), text('Follow the permission rules. '.repeat(100))],
  tools: [...captured.tools, ...['Skill', 'Agent', 'ToolSearch', 'mcp__recall__recall'].map(name => ({ name, description: 'Look up a capability.', input_schema: { type: 'object' } }))],
  deferred: text('<available-deferred-tools>\n' + Array.from({ length: 150 }, (_, i) => `mcp__fixture__tool_${i}`).join('\n') + '\n</available-deferred-tools>'),
  skills: reminder(`The following skills are available for use with the Skill tool:\n\n${list('skill', 95)}`),
  agents: reminder(`Available agent types:\n\n${list('agent', 55)}`),
  mcp: text('# MCP Server Instructions\n\n## Fixture\n' + 'Check permissions before changing shared resources. '.repeat(130)),
  rules: reminder('# CLAUDE.md\n' + 'Follow the repository rules. '.repeat(150)),
  user: text('Hi'),
};
const { system, tools, ...content } = parts;
const request = { system, tools, messages: [{ role: 'user', content: Object.values(content) }] };
const measure = ask => Object.fromEntries(Object.keys(parts).map((name, i) => [name,
  tokens(i < 2 ? ask[name] : ask.messages[0].content[i - 2])]));
const before = plain(request);
if (require.main === module && process.argv.includes('--baseline')) console.table(measure(before));
else if (require.main === module) main().catch(error => { console.error('Lean-chat checks failed:', error.name, error.code, error.stack.split('\n').filter(line => line.includes('    at ')).join('\n')); process.exitCode = 1; });

async function main() {
  const { open } = require('../plugins/Providers/router');
  const recall = require('../plugins/ChatSearch/recall-tool');
  const { once } = require('node:events');
  const { randomUUID } = require('node:crypto');
  let sent, answer;
  const upstream = require('node:http').createServer(async (req, res) => {
    const body = [];
    for await (const chunk of req) body.push(chunk);
    sent = JSON.parse(Buffer.concat(body));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(answer || {}));
  }).listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const chat = randomUUID(), legacy = randomUUID();
  let search, router;
  try {
    search = await recall.open(() => new Map([[chat, { cliSessionId: chat }], [legacy, { cliSessionId: legacy }]]), () => null);
    router = await open({ sample: { models: { sample: true }, rooms: { sample: 100000 }, url: `http://127.0.0.1:${upstream.address().port}` } }, () => '', {}, () => {});
    const { ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: token } = router.env('sample', 'sample');
    const post = (session, messages, path = '', base = url, tools = request.tools) => fetch(base + '/v1/messages' + path, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, connection: 'close', 'x-claude-code-session-id': session },
      body: JSON.stringify({ ...request, model: 'sample', max_tokens: 1024, messages, tools }),
    });
    const unknown = reminder('Available agent types:\n\n- alpha: Known-looking entry\nUnrecognized format.');
    const first = { role: 'user', content: [...request.messages[0].content, unknown] };
    const counted = await post(chat, [first], '/count_tokens');
    assert.ok(counted.ok);
    const { input_tokens } = await counted.json();
    assert.ok(input_tokens < 12000);
    assert.ok((await post(chat, [first])).ok);
    const initial = sent.messages[0];
    const after = measure(sent), baseline = measure(before);
    console.table(Object.fromEntries(Object.keys(after).map(name => [name, { before: baseline[name], after: after[name] }])));
    assert.deepEqual(initial.content.filter((_, i) => i !== 1 && i !== 2), first.content.filter((_, i) => i !== 1 && i !== 2));
    assert.deepEqual(sent.tools.map(t => t.name), ['Bash', 'Skill', 'Agent', 'mcp__recall__recall']);
    const prefix = sent.system;
    answer = { content: [{ type: 'tool_use', id: 'toolu_test', name: 'Monitor', input: { query: 'synthetic' } }] };
    const unsolicited = await (await post(chat, [first])).json();
    assert.deepEqual(unsolicited.content[0].input, { id: 'toolu_ven_tool_Monitor' });
    assert.equal(unsolicited.content[0].name, 'mcp__recall__recall');
    answer = undefined;
    const id = initial.content[1].text.match(/toolu_ven_catalog_[a-f0-9]{32}_/)[0] + '1';
    const get = async (session, tool = id) => {
      const env = search.env(session);
      return (await fetch(`http://127.0.0.1:${env.VENCLAVE_RECALL_PORT}/recall?session=${session}&id=${tool}`,  {
        method: 'POST', headers: { authorization: `Bearer ${env.VENCLAVE_RECALL_TOKEN}` },
      })).json();
    };
    assert.equal(await get(chat), list('skill', 1));
    assert.match(await get(legacy), /not found/);
    const definition = await get(chat, 'toolu_ven_tool_Monitor');
    assert.ok(definition.includes(JSON.stringify(captured.tools[1])) && definition.includes('Call Monitor again'));
    const history = [first, { role: 'assistant', content: unsolicited.content }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_test', content: definition }] }];
    for (let i = 0; i < 10; i++) {
      history.push({ role: 'assistant', content: [text('Acknowledged.')] }, { role: 'user', content: [text('Continue.')] });
      assert.ok((await post(chat, history)).ok);
      assert.deepEqual(sent.messages[0], initial);
      assert.deepEqual(sent.system, prefix);
      assert.deepEqual(sent.tools.at(-1), captured.tools[1]);
    }
    const withSecond = [...history, { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_second', name: 'Workflow', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_second', content: 'Done.' }] }];
    assert.ok((await post(chat, withSecond)).ok);
    assert.deepEqual(sent.tools.slice(-2), captured.tools.slice(1));
    assert.ok((await post(chat, history)).ok);
    assert.deepEqual(sent.tools.slice(-2), captured.tools.slice(1));
    assert.ok((await post(legacy, history)).ok);
    assert.deepEqual(sent.messages[0], first);
    assert.ok((await post(legacy, [first])).ok);
    assert.deepEqual(sent.messages[0], first);
    assert.ok((await post(randomUUID(), [first], '', router.env('sample', 'sample', true).ANTHROPIC_BASE_URL)).ok);
    assert.deepEqual(sent.tools, request.tools);
    const noRecall = request.tools.filter(t => !t.name.includes('recall'));
    assert.ok((await post(randomUUID(), [first], '', url, noRecall)).ok);
    assert.deepEqual(sent.tools, noRecall);
    console.log('Lean-chat checks passed; estimated request tokens:', input_tokens);
  } finally {
    router?.close();
    search?.close();
    upstream.close();
    upstream.closeAllConnections();
  }
}

{ // A tool that must be used comes whole at once, and one that changed or left is never sent as it was.
  const assert = require('node:assert/strict'), { prepareTools } = require('../plugins/Providers/tool-catalog');
  const tool = (name, about = name) => ({ name, description: about, input_schema: { type: 'object' } }), names = r => r.ask.tools.map(t => t.name);
  const ask = (tools, more) => ({ messages: [{ role: 'user', content: 'x' }], tools: [tool('Read'), tool('mcp__recall__recall'), ...tools], ...more });
  const forced = prepareTools(ask([tool('Monitor'), tool('mcp__a__b')], { tool_choice: { type: 'tool', name: 'Monitor' } }));
  assert.deepEqual(names(forced), ['Read', 'mcp__recall__recall', 'Monitor']); assert.deepEqual(forced.hidden, ['mcp__a__b']);
  const changed = prepareTools(ask([tool('Monitor', 'new'), tool('mcp__a__b')]), forced.active); assert.equal(changed.ask.tools.at(-1).description, 'new');
  const gone = prepareTools(ask([tool('mcp__a__b')]), changed.active); assert.deepEqual(names(gone), ['Read', 'mcp__recall__recall']);
  assert.deepEqual(names(prepareTools(ask([]), gone.active)), ['Read', 'mcp__recall__recall']);
  assert.equal(names(prepareTools(ask([tool('Monitor')]), gone.active)).at(-1), 'Monitor', 'back again, still loaded');
}
