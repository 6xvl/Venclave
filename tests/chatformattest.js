// OpenAI's chat format: what is sent, and what comes back in odd pieces. Then one chat through the installed Claude Code.
//   node chatformattest.js [path of claude.exe]
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), { spawn } = require('child_process');
const { open } = require('../plugins/Providers/router');
const { made, test } = require('../plugins/Providers/own');
const KEY = 'fake-key-abc', work = fs.mkdtempSync(path.join(os.tmpdir(), 'chatformat-'));
let reply = null, seen = [];
const server = http.createServer(async (req, res) => {
  let text = ''; for await (const p of req) text += p;
  const body = text && JSON.parse(text); seen.push({ body, headers: req.headers, url: req.url });
  await reply(res, body);
});
const chunk = (delta, more) => ({ id: 'c', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: null, ...more }] });
const end = why => chunk({}, { finish_reason: why });
const call = (index, id, name, args) => chunk({ tool_calls: [{ index, ...(id && { id, type: 'function' }), function: { ...(name && { name }), ...(args !== undefined && { arguments: args }) } }] });
const sends = (events, { cut, bytes, done = 'data: [DONE]\n\n' } = {}) => async res => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const all = Buffer.from(': hello\n\n' + events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('') + (cut ? '' : done));
  for (let i = 0; i < all.length; i += bytes || all.length) { res.write(all.subarray(i, i + (bytes || all.length))); if (bytes) await new Promise(setImmediate); }
  if (cut) { await new Promise(r => setTimeout(r, 50)); res.destroy(); } else res.end();
};
function engine() {
  if (process.argv[2]) return process.argv[2];
  const found = [], walk = (at, deep) => { for (const e of fs.readdirSync(at, { withFileTypes: true })) { const p = path.join(at, e.name); if (e.isDirectory() && deep) walk(p, deep - 1); else if (e.name === 'claude.exe') found.push(p); } };
  const base = path.join(process.env.LOCALAPPDATA, 'Claude-Data');
  for (const d of fs.readdirSync(base)) { const p = path.join(base, d, 'claude-code'); if (fs.existsSync(p)) walk(p, 3); }
  return found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
}

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/v1', kept = {}, logs = [];
  const record = { url, name: 'Fake', seen: { api: url, shape: 'chat', models: [{ id: 'org/model-1', name: 'Model 1', room: 200000 }] } };
  const providers = { fake: made('fake', record, () => KEY), strict: { ...made('strict', record, () => KEY), usage: false } }, model = 'fake:org-model-1';
  let nowKey = KEY; providers.fake = made('fake', record, () => nowKey);
  const router = await open(providers, () => nowKey, kept, t => logs.push(t));
  const ask = (body, id = 'fake') => fetch(router.env(id, model).ANTHROPIC_BASE_URL + '/v1/messages', { method: 'POST', headers: { authorization: 'Bearer ' + kept.secret }, body: JSON.stringify({ model: model.replace('fake', id), max_tokens: 500, messages: [{ role: 'user', content: 'hi' }], ...body }) });
  // Both ways: in one piece and streamed, which must say the same.
  const get = async (events, more, body) => {
    reply = sends(events, more);
    const whole = await (await ask(body)).json(), text = await (await ask({ stream: true, ...body })).text();
    const streamed = text.split('\n').filter(l => l.startsWith('data:')).map(l => JSON.parse(l.slice(5)));
    return { whole, streamed, error: (streamed.find(e => e.type === 'error') || {}).error };
  };
  try {
    // Pictures, tools and their results, words of the system in the middle, long names, ids that others don't take.
    const LONG = 'mcp__' + 'x'.repeat(80), tool = name => ({ name, description: 'd', input_schema: { type: 'object' } }), image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } };
    let { whole } = await get([chunk({ content: 'ok' }), end('stop')], {}, { system: [{ type: 'text', text: 'Be good.' }], tools: [tool(LONG), tool('Read')], tool_choice: { type: 'tool', name: LONG }, messages: [
      { role: 'user', content: [{ type: 'text', text: 'look' }, image] },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'foreign', signature: 'x' }, { type: 'text', text: 'I read' }, { type: 'tool_use', id: 'toolu_a', name: LONG, input: { a: 1 } }, { type: 'tool_use', id: 'toolu_b', name: 'Read', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_a', content: [{ type: 'text', text: 'see' }, image] }, { type: 'tool_result', tool_use_id: 'toolu_b', is_error: true, content: 'no file' }, { type: 'text', text: 'go on' }] },
      { role: 'system', content: 'a note' }] });
    const { body, headers, url: at } = seen.at(-1), [system, first, said, a, b, rest, note] = body.messages;
    assert.equal(at, '/v1/chat/completions'); assert.equal(headers.authorization, 'Bearer ' + KEY); assert(!headers['x-api-key']);
    assert.equal(body.model, 'org/model-1'); assert.deepEqual(system, { role: 'system', content: 'Be good.' });
    assert.deepEqual(first.content, [{ type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }]);
    assert.equal(said.content, 'I read'); assert.equal(said.tool_calls.length, 2); assert(!JSON.stringify(said).includes('foreign'));
    for (const c of said.tool_calls) assert.match(c.id, /^[a-z0-9]{9}$/);
    assert.deepEqual([a, b].map(m => [m.role, m.tool_call_id, m.content]), [['tool', said.tool_calls[0].id, 'see'], ['tool', said.tool_calls[1].id, 'The tool failed: no file']]);
    assert.deepEqual([rest.role, rest.content.map(p => p.type)], ['user', ['image_url', 'text']]); assert.match(note.content, /system-reminder[\s\S]*a note/); assert.equal(note.role, 'user');
    assert.equal(said.tool_calls[0].function.name.length, 64); assert.equal(body.tool_choice.function.name, said.tool_calls[0].function.name); assert.equal(body.tools[0].function.name, said.tool_calls[0].function.name);
    assert.equal(body.stream_options.include_usage, true); await (await ask({}, 'strict')).text(); assert(!('stream_options' in seen.at(-1).body) && !('tools' in seen.at(-1).body) && !('tool_choice' in seen.at(-1).body));
    assert.deepEqual(whole.usage.output_tokens, 0, 'no usage given'); assert.equal(whole.stop_reason, 'end_turn');

    // Split arguments of several calls, mixed, a byte at a time. The usage comes last, without a choice.
    const LONGER = seen.at(-1) && said.tool_calls[0].function.name;
    let got = await get([chunk({ role: 'assistant', content: '' }), chunk({ reasoning_content: 'hm ' }), chunk({ reasoning_content: 'yes' }), chunk({ content: 'Räd ' }), chunk({ content: '\u{1F600}' }),
      call(0, 'functions.Read:0', LONGER, '{"file'), call(1, 'c2', 'Read', ''), call(0, null, null, '_path":"a"}'), call(1, null, null, '{"file_path":'), call(1, null, null, '"b"}'), end('tool_calls'),
      { choices: [], usage: { prompt_tokens: 100, completion_tokens: 7, prompt_tokens_details: { cached_tokens: 60 } } }], { bytes: 7 }, { tools: [tool(LONG), tool('Read')] });
    assert.deepEqual(got.whole.content, [{ type: 'thinking', thinking: 'hm yes', signature: 'venclave-chat:fake' }, { type: 'text', text: 'Räd \u{1F600}' }, { type: 'tool_use', id: 'functions_Read_0', name: LONG, input: { file_path: 'a' } }, { type: 'tool_use', id: 'c2', name: 'Read', input: { file_path: 'b' } }]);
    assert.equal(got.whole.stop_reason, 'tool_use'); assert.deepEqual([got.whole.usage.input_tokens, got.whole.usage.cache_read_input_tokens, got.whole.usage.output_tokens], [40, 60, 7]);
    const open_ = got.streamed.filter(e => e.type === 'content_block_start').map(e => e.index), closed = got.streamed.filter(e => e.type === 'content_block_stop').map(e => e.index);
    assert.deepEqual([open_, closed], [[0, 1, 2, 3], [0, 1, 2, 3]]); assert.equal(got.streamed.at(-1).type, 'message_stop');
    // That reasoning goes back to the one it is from, and to nobody else.
    const later = [{ role: 'user', content: 'a' }, { role: 'assistant', content: got.whole.content }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'functions_Read_0', content: 'x' }, { type: 'tool_result', tool_use_id: 'c2' }] }];
    reply = sends([end('stop')]);
    await (await ask({ messages: later })).text(); assert.equal(seen.at(-1).body.messages[1].reasoning_content, 'hm yes'); assert.equal(seen.at(-1).body.messages[3].content, 'No output.');
    await (await ask({ messages: later }, 'strict')).text(); assert(!('reasoning_content' in seen.at(-1).body.messages[1]));

    // Calls without an index or an id, arguments as an object, none at all, parts as a list, everything in one event.
    got = await get([chunk({ content: [{ type: 'thinking', thinking: [{ type: 'text', text: 'so' }] }, { type: 'text', text: 'T' }] }), chunk({ tool_calls: [{ function: { name: 'Read', arguments: { a: 1 } } }] }), chunk({ tool_calls: [{ id: 'z', function: { name: 'List' } }] }, { finish_reason: 'stop' })], { done: 'data:[DONE]\n\n' });
    assert.deepEqual(got.whole.content.map(c => [c.type, c.input, c.name]), [['thinking', undefined, undefined], ['text', undefined, undefined], ['tool_use', { a: 1 }, 'Read'], ['tool_use', {}, 'List']]); assert.match(got.whole.content[2].id, /^call_/);
    // Services that number every call 0, or give no ids: their pieces still make two calls.
    const piece = (id, name, args, index) => chunk({ tool_calls: [{ ...(index !== undefined && { index }), ...(id && { id }), function: { ...(name && { name }), arguments: args } }] });
    for (const [why, parts] of Object.entries({
      'all 0': [piece('x', 'Read', '{"a"', 0), piece(0, 0, ':1}', 0), piece('y', 'Read', '{"b"', 0), piece(0, 0, ':2}', 0)],
      'no ids': [piece(0, 'Read', '{"a"', 0), piece(0, 0, ':1}', 0), piece(0, 'Read', '{"b"', 0), piece(0, 0, ':2}', 0)],
      'nothing': [piece(0, 'Read', '{"a"'), piece(0, 0, ':1}'), piece(0, 'List', '{"b"'), piece(0, 0, ':2}')],
      'all of it each time': [piece('x', 'Read', '{"a"', 0), piece('x', 'Read', ':1}', 0), piece('y', 'Read', '{"b"', 1), piece('y', 'Read', ':2}', 1)],
      'mixed': [piece('x', 'Read', '{"a"', 0), piece('y', 'Read', '{"b"', 1), piece(0, 0, ':1}', 0), piece(0, 0, ':2}', 1)],
    })) { got = await get([...parts, end('tool_calls')]); assert.deepEqual(got.whole.content?.map(c => c.input), [{ a: 1 }, { b: 2 }], why); }
    // Cut off by its length: what is whole counts, half a call doesn't.
    got = await get([chunk({ content: 'long' }), call(0, 'x', 'Read', '{"a'), end('length')]); assert.equal(got.whole.stop_reason, 'max_tokens'); assert.equal(got.whole.content.length, 1);
    got = await get([call(0, 'x', 'Read', '{"a'), end('tool_calls')]); assert.match(got.error.message, /tool Read in a way/);
    // An error in the middle, with the key in it, and a cut connection.
    got = await get([chunk({ content: 'he' }), { error: { message: 'Overloaded for ' + KEY, code: 503 } }]); assert.equal(got.error.message, 'Overloaded for (your key)'); assert.equal(got.whole.error.message, 'Overloaded for (your key)');
    got = await get([chunk({ content: 'he' })], { cut: true }); assert.match(got.error.message, /connection ended before/);
    got = await get([chunk({ content: 'he' })]); assert.match(got.error.message, /connection ended before/, 'ended without a reason');
    // Refused before it began: the service's own words, and too long is tried once more with less.
    reply = res => { res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '7' }); res.end('{"error":{"message":"slow down"}}'); };
    let no = await ask({}); assert.deepEqual([no.status, no.headers.get('retry-after'), (await no.json()).error.message], [429, '7', 'Fake: slow down']);
    let tries = 0; const good = sends([chunk({ content: 'ok' }), end('stop')]);
    reply = async res => { if (tries++) return good(res); nowKey = 'key-of-another-address'; res.writeHead(400, { 'content-type': 'application/json' }); res.end('{"error":{"message":"too long","code":"context_length_exceeded"}}'); };
    assert.equal((await ask({ messages: [{ role: 'user', content: 'a '.repeat(500) }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }] })).status, 200); assert.equal(tries, 2);
    assert.deepEqual(seen.slice(-2).map(s => s.headers.authorization), Array(2).fill('Bearer ' + KEY), 'a key that is new meanwhile stays out of it'); nowKey = KEY;
    // Sent on to another address, a chat doesn't follow.
    reply = res => { res.writeHead(307, { location: '/elsewhere' }); res.end(); }; no = await ask({}); assert.equal(no.status, 502); assert.equal(seen.at(-1).url, '/v1/chat/completions');

    // Which format a server speaks is seen in its list. What can't chat and what is Claude's own is left out.
    const lists = rows => { reply = res => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(rows)); }; return test({ url }, KEY); };
    let found = await lists({ data: [{ id: 'a/b', object: 'model', context_length: 9000 }, { id: 'text-embedding-3', object: 'model' }, { id: 'anthropic/claude-x', object: 'model' }, null, { id: 5 }] });
    assert.deepEqual([found.state, found.shape, found.models], ['ready', 'chat', [{ id: 'a/b', name: 'b', room: 9000 }]]);
    found = await lists({ data: [{ type: 'model', id: 'm', display_name: 'M' }] }); assert.deepEqual([found.shape, found.models], ['messages', [{ id: 'm', name: 'M' }]]);

    // Names no list can keep are left out, the others stay.
    found = await lists({ data: [{ id: ' ', object: 'model' }, { id: 'a\nb', object: 'model' }, { id: 'x/', object: 'model', name: 'two\nlines' }, { id: 'good', object: 'model' }] });
    assert.deepEqual(found.models, [{ id: 'x/', name: 'x/' }, { id: 'good', name: 'good' }]);

    // One chat through Claude Code, with a tool.
    fs.writeFileSync(path.join(work, 'note.txt'), 'the word is PELICAN');
    const say = sends([chunk({ content: 'chat ' }), chunk({ content: 'done' }), end('stop')]);
    reply = (res, body) => (body.tools && !JSON.stringify(body).includes('PELICAN') ? sends([call(0, 'call:1', 'Read', '{"file_path":'), call(0, null, null, JSON.stringify(path.join(work, 'note.txt')) + '}'), end('tool_calls')], { bytes: 11 }) : say)(res);
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/i.test(k)));
    const out = await new Promise(done => {
      const child = spawn(engine(), ['-p', '--output-format', 'stream-json', '--verbose', '--model', model, '--strict-mcp-config', '--allowedTools', 'Read'], { cwd: work, windowsHide: true, env: { ...clean, CLAUDE_CONFIG_DIR: path.join(work, 'config'), CLAUDE_CODE_MAX_RETRIES: '0', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop-3p', ...router.env('fake', model) } });
      let all = ''; child.stdout.on('data', t => { all += t; }); child.stderr.on('data', t => { all += t; }); const late = setTimeout(() => child.kill(), 60000);
      child.on('close', () => { clearTimeout(late); done(all); }); child.stdin.end('read the note');
    });
    const last = out.trim().split('\n').filter(l => l[0] === '{').map(l => JSON.parse(l)).findLast(l => l.type === 'result');
    assert.equal(last && last.result, 'chat done', out.slice(-600)); assert(seen.some(s => s.body?.messages?.some(m => m.role === 'tool' && m.content.includes('PELICAN'))));
    console.log('chat format ok');
  } finally { router.close(); server.close(); server.closeAllConnections(); fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
})().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
