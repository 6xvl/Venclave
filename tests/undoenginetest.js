// Undo inside the installed Claude Code: a stand-in for the AI says which tools to call, so it costs no tokens.
//   node undoenginetest.js [path of claude.exe]
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process');
const { open } = require('../plugins/Undo/server');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function engine() {
  if (process.argv[2]) return process.argv[2];
  const found = [], walk = (at, deep) => { for (const e of fs.readdirSync(at, { withFileTypes: true })) { const p = path.join(at, e.name); if (e.isDirectory() && deep) walk(p, deep - 1); else if (e.name === 'claude.exe') found.push(p); } };
  const base = path.join(process.env.LOCALAPPDATA || '', 'Claude-Data');
  if (fs.existsSync(base)) for (const d of fs.readdirSync(base)) { const p = path.join(base, d, 'claude-code'); if (fs.existsSync(p)) walk(p, 3); }
  return found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
}
const program = engine();
if (!program) { console.log('undoenginetest skipped: no Claude Code of the app here'); process.exit(); }

// A prompt carries its steps, each a list of tool calls: also the prompt of a helper.
const script = steps => `SCRIPT:${Buffer.from(JSON.stringify(steps)).toString('base64')};`;
let calls = 0;
const server = http.createServer(async (req, res) => {
  let text = ''; for await (const part of req) text += part;
  if (!/\/v1\/messages(\?|$)/.test(req.url)) return res.writeHead(404).end('{}');
  const body = JSON.parse(text); let steps = [], done = 0;
  for (const { role, content } of body.messages) {
    const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : content;
    if (role === 'assistant') { if (parts.some(p => p.type === 'tool_use')) done++; continue; }
    for (const part of parts) { const found = part.type === 'text' && /SCRIPT:([\w+/=]+);/.exec(part.text); if (found) { steps = JSON.parse(Buffer.from(found[1], 'base64')); done = 0; } }
  }
  const step = body.tools?.length ? steps[done] || [] : [];
  if (!done) await wait(800);   // an AI takes this long too, and the picture is made meanwhile
  const content = step.length ? step.map(({ name, input }) => ({ type: 'tool_use', id: `toolu_${Date.now()}_${calls++}`, name: name === 'undo' ? body.tools.find(t => /undo__undo$/.test(t.name)).name : name, input })) : [{ type: 'text', text: 'done' }];
  const message = { id: 'msg_' + calls++, type: 'message', role: 'assistant', model: body.model, content, stop_reason: step.length ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: 5, output_tokens: 5 } };
  if (!body.stream) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(message));
  const say = (type, more) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`);
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  say('message_start', { message: { ...message, content: [], stop_reason: null } });
  content.forEach((part, index) => {
    say('content_block_start', { index, content_block: part.type === 'text' ? { type: 'text', text: '' } : { ...part, input: {} } });
    say('content_block_delta', { index, delta: part.type === 'text' ? { type: 'text_delta', text: part.text } : { type: 'input_json_delta', partial_json: JSON.stringify(part.input) } });
    say('content_block_stop', { index });
  });
  say('message_delta', { delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage: { output_tokens: 5 } }); say('message_stop'); res.end();
});

(async () => {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(process.env.UNDO_TEST_TEMP || os.tmpdir(), 'undo-engine-'))), home = path.join(base, 'home'), cwd = path.join(base, 'project');
  for (const folder of [home, cwd]) fs.mkdirSync(folder);
  const at = name => path.join(cwd, name), get = name => fs.existsSync(at(name)) ? fs.readFileSync(at(name), 'utf8').trim() : null;
  for (const name of ['a.txt', 'gone.txt', 'mine.txt']) fs.writeFileSync(at(name), 'old\r\n');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const session = crypto.randomUUID(), bridge = await open(() => new Map([[1, { cliSessionId: session }]]), home, path.join(base, 'data'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ANTHROPIC|VENCLAVE)/i.test(key)));
  const child = spawn(program, ['--print', '--verbose', '--input-format', 'stream-json', '--output-format', 'stream-json', '--model', 'claude-sonnet-5-6', '--permission-mode', 'bypassPermissions',
    '--session-id', session, '--plugin-dir', path.join(__dirname, '../plugins/Undo/engine')], { cwd, windowsHide: true, env: { ...env, ...bridge.env(session), CLAUDE_CONFIG_DIR: home, ANTHROPIC_API_KEY: 'fake',
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: 'true', DISABLE_AUTOUPDATER: '1' } });
  let text = '', wrong = '', results = [], ended = [];
  child.stderr.on('data', part => { wrong += part; });
  child.stdout.on('data', part => {
    text += part;
    for (let i; (i = text.indexOf('\n')) >= 0; text = text.slice(i + 1)) {
      const row = JSON.parse(text.slice(0, i));
      for (const item of row.type === 'user' && Array.isArray(row.message.content) ? row.message.content : []) if (item.type === 'tool_result') results.push(JSON.stringify(item.content));
      if (row.type === 'result') ended.shift()?.();
    }
  });
  const gone = new Promise((_, reject) => child.on('exit', code => reject(new Error(`Claude Code ended with ${code}: ${wrong}`)))); gone.catch(() => {});
  const ask = steps => { const end = new Promise(resolve => ended.push(resolve)); child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: script(steps) } }) + '\n'); return Promise.race([end, gone]); };
  const sh = command => ({ name: 'Bash', input: { command, description: 'x' } }), undo = input => ({ name: 'undo', input });
  const helper = (steps, run_in_background) => ({ name: 'Agent', input: { description: 'help', prompt: script(steps), subagent_type: 'general-purpose', run_in_background } });
  const last = () => JSON.parse(results.at(-1))[0]?.text ?? JSON.parse(results.at(-1));
  try {
    await ask([[sh('echo new > a.txt; rm gone.txt; echo x > made.txt')], [{ name: 'Write', input: { file_path: at('own.txt'), content: 'own' } }], [helper([[sh('echo h > helper.txt')]], false)]]);
    assert.deepEqual(['a.txt', 'gone.txt', 'made.txt', 'own.txt', 'helper.txt'].map(get), ['new', null, 'x', 'own', 'h']);
    await wait(1000);
    fs.writeFileSync(at('mine.txt'), 'my own words');
    await ask([[undo({ back: 1 })]]);
    assert.match(last(), /a\.txt \+1 -1 \[a command\]/); assert.match(last(), /own\.txt .*\[Claude’s tool\]/); assert.match(last(), /helper\.txt .*\[a command\]/); assert(!/mine\.txt|may not be all/.test(last()), last());
    await ask([[undo({ back: 1, apply: true })]]);
    assert.deepEqual(['a.txt', 'gone.txt', 'made.txt', 'own.txt', 'helper.txt', 'mine.txt'].map(get), ['old', 'old', null, null, null, 'my own words'], last());
    await ask([[undo({ redo: true, apply: true })]]);
    assert.deepEqual(['a.txt', 'gone.txt', 'made.txt', 'own.txt', 'helper.txt'].map(get), ['new', null, 'x', 'own', 'h'], last());
    console.log('ok commands, Claude’s tool and a helper go back and forward in one request');

    await ask([[helper([[sh('sleep 2; echo late > late.txt')]], true)]]);
    assert.equal(get('late.txt'), null, 'the answer came first');
    for (let i = 0; i < 50 && !get('late.txt'); i++) await wait(200);
    await wait(1000);
    await ask([[undo({ back: 1, apply: true })]]);
    assert.equal(get('late.txt'), null, last()); assert.equal(get('a.txt'), 'new');
    console.log('ok what a helper did after the answer goes back with its request');
    await ask([[sh('echo good > good.txt')]]); await wait(1000);
    await ask([[sh('echo bad > bad.txt')], [undo({ back: 1, apply: true })]]);
    assert.deepEqual(['good.txt', 'bad.txt'].map(get), ['good', null], last());
    await ask([[undo({ redo: true, apply: true })]]); assert.equal(get('bad.txt'), 'bad');
    await ask([[undo({ back: 1, apply: true })]]); assert.deepEqual(['good.txt', 'bad.txt'].map(get), ['good', null], last());
    console.log('ok own try in the same request goes back, the request before stays');
    // Taken back and done in another way, in one request: what the edit meets is from undo, not from a stranger.
    const edit = content => ({ name: 'Write', input: { file_path: at('way.txt'), content } });
    await ask([[edit('zero')]]); await wait(1000); await ask([[edit('first')]]); await wait(1000);
    await ask([[undo({ back: 1, apply: true })], [{ name: 'Read', input: { file_path: at('way.txt') } }], [edit('second')], [sh('sleep 1')]]); await wait(1000);
    assert.equal(get('way.txt'), 'second');
    await ask([[undo({ back: 1 })]]); assert.match(last(), /Would restore .*way\.txt/); assert(!last().includes('Refused'), last());
    await ask([[undo({ redo: true })]]); assert.match(last(), /Refused .*way\.txt: changed since undo/);
    console.log('ok an edit after undo in the same request goes back');
    console.log('undoenginetest ok');
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally {
    const end = new Promise(resolve => child.on('exit', resolve));
    child.stdin.end(); setTimeout(() => child.kill(), 3000).unref(); await end;
    bridge.close(); server.close(); server.closeAllConnections(); await wait(200);
    if (process.exitCode) console.error('left for a look:', base); else fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
})();
