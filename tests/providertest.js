// One chat through the installed Claude Code: DeepSeek, then Codex, then Claude again. All three are stand-ins on this PC.
//   node providertest.js [path of claude.exe]
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { spawn } = require('child_process');
const { open, signed } = require('../plugins/Providers/router.js');
const { keyIn, look, shortNames, calledBy, senders, helpers, writeAgents } = require('../plugins/Providers/index.js'), logoFor = require('../plugins/_core/logos');
const { mostUsed, untitled, titleModule } = require('../plugins/Providers/app.js');
const { chats, engines } = require('../plugins/_core/Claude/App/engines');

const LONG_NAME = 'mcp__' + 'x'.repeat(80);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'providertest-'));
const seen = [];

function engine() {
  if (process.argv[2]) return process.argv[2];
  const found = [], walk = (at, deep) => { for (const e of fs.readdirSync(at, { withFileTypes: true })) { const p = path.join(at, e.name); if (e.isDirectory() && deep) walk(p, deep - 1); else if (e.name === 'claude.exe') found.push(p); } };
  const base = path.join(process.env.LOCALAPPDATA, 'Claude-Data');
  for (const d of fs.readdirSync(base)) { const p = path.join(base, d, 'claude-code'); if (fs.existsSync(p)) walk(p, 3); }
  return found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
}

const sse = (res, events) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const e of events) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`); res.end(); };
const claudish = (blocks, stop) => [
  { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 0 } } },
  ...blocks.flatMap(([block, ...deltas], index) => [{ type: 'content_block_start', index, content_block: block }, ...deltas.map(delta => ({ type: 'content_block_delta', index, delta })), { type: 'content_block_stop', index }]),
  { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 5 } }, { type: 'message_stop' },
];
const thinks = (text, signature) => [{ type: 'thinking', thinking: '', signature: '' }, { type: 'thinking_delta', thinking: text }, { type: 'signature_delta', signature }];
const says = text => [{ type: 'text', text: '' }, { type: 'text_delta', text }];
const reads = file => [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }, { type: 'input_json_delta', partial_json: JSON.stringify({ file_path: file }) }];

const fake = http.createServer(async (req, res) => {
  let text = ''; for await (const p of req) text += p;
  const body = text ? JSON.parse(text) : {}, who = req.url.split('/')[1];
  if (req.url.includes('count_tokens')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"input_tokens":1}'); }
  if (!body.model) { console.log('other request:', req.method, req.url); res.writeHead(404); return res.end(); }
  seen.push({ who, url: req.url, headers: req.headers, body, text });
  if (who === 'claude' && !/^claude/.test(body.model)) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"type":"error","error":{"type":"not_found_error","message":"model: ' + body.model + '"}}'); }
  if (text.includes('FAIL_PLEASE')) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end('{"error":{"message":"no such thing"}}'); }
  if (who === 'codex') {
    const back = body.input.some(i => i.type === 'function_call_output' && i.call_id === 'call_9');
    const reasoning = { type: 'response.output_item.done', item: { type: 'reasoning', encrypted_content: 'SECRET' } };
    const done = { type: 'response.completed', response: { status: 'completed', usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 60 }, output_tokens: 7 } } };
    if (!body.tools.length || back) return sse(res, [{ type: 'response.output_text.delta', delta: 'codex ' }, { type: 'response.output_text.delta', delta: 'done' }, { type: 'response.output_item.done', item: { type: 'message' } }, done]);
    return sse(res, [{ type: 'response.reasoning_summary_text.delta', delta: 'hm' }, reasoning, { type: 'response.output_item.done', item: { type: 'function_call', call_id: 'call_9', name: 'Read', arguments: JSON.stringify({ file_path: path.join(work, 'note.txt') }) } }, done]);
  }
  if (who === 'claude' && text.includes('ASK_THE_OTHERS') && !text.includes('toolu_a0')) return sse(res, claudish(['codex', 'deepseek'].map((id, i) =>
    [{ type: 'tool_use', id: 'toolu_a' + i, name: 'Agent', input: {} }, { type: 'input_json_delta', partial_json: JSON.stringify({ subagent_type: 'providers:' + id, description: 'look', prompt: (id === 'deepseek' ? 'model: deepseek-v4-pro\n' : '') + (text.includes('WITH_HELPERS') && id === 'deepseek' ? 'START_A_HELPER' : 'TASK_FOR_' + id), run_in_background: false }) }]), 'tool_use'));
  if (who === 'claude' && text.includes('ASK_THE_LOCAL') && !text.includes('toolu_a0')) return sse(res, claudish([[{ type: 'tool_use', id: 'toolu_a0', name: 'Agent', input: {} }, { type: 'input_json_delta', partial_json: JSON.stringify({ subagent_type: 'providers:local', description: 'look', prompt: 'TASK_FOR_local', run_in_background: false }) }]], 'tool_use'));
  // An agent of ours can start one too, also one of Claude's by name.
  if (who === 'deepseek' && text.includes('START_A_HELPER') && !text.includes('toolu_h')) return sse(res, claudish(['', 'sonnet'].map((model, i) => [{ type: 'tool_use', id: 'toolu_h' + i, name: 'Agent', input: {} }, { type: 'input_json_delta', partial_json: JSON.stringify({ subagent_type: 'general-purpose', description: 'help', prompt: 'JOB_FOR_A_HELPER', ...(model && { model }), run_in_background: false }) }]), 'tool_use'));
  const read = text.includes('START_A_HELPER') || text.includes('JOB_FOR_A_HELPER') || JSON.stringify(body.messages.slice(text.includes('TASK_FOR_') ? 0 : -1)).includes('tool_result');
  if (who === 'deepseek' && body.tools && !read) return sse(res, claudish([thinks('let me look', 'ds-signature'), reads(path.join(work, 'note.txt'))], 'tool_use'));
  sse(res, claudish([says(who + ' done')], 'end_turn'));
});

// Started like the app does it, through the plugin's hook.
const starter = { spawn };
function turn(env, model, prompt, chat, more = []) {
  return new Promise((resolve, reject) => {
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/i.test(k)));
    const child = starter.spawn(engine(), ['-p', '--output-format', 'stream-json', '--verbose', '--model', model, '--strict-mcp-config', '--allowedTools', 'Read', ...more, ...(chat ? ['--resume', chat] : [])],
      { cwd: work, windowsHide: true, env: { ...clean, CLAUDE_CONFIG_DIR: path.join(work, 'config'), CLAUDE_CODE_MAX_RETRIES: '0', ...env } });
    let out = '', err = '';
    child.stdout.on('data', t => { out += t; }); child.stderr.on('data', t => { err += t; });
    const late = setTimeout(() => child.kill(), 60000);
    child.on('close', () => { clearTimeout(late); try { const lines = out.trim().split('\n').map(l => JSON.parse(l)); resolve({ ...lines.findLast(m => m.type === 'result'), lines }); } catch (e) { reject(new Error('the engine said: ' + (out + err).slice(-800))); } });
    child.stdin.end(typeof prompt === 'string' ? prompt : prompt.map(l => JSON.stringify(l)).join('\n') + '\n');
  });
}

// The app's part, on stand-ins shaped like its manager.
async function app() {
  const calls = [], sessions = { a: { model: 'claude-opus-5-6', backend: { kind: 'local' } }, far: { model: 'claude-opus-5-6', backend: { kind: 'ssh' } } };
  const of = id => ({ 'gpt-6-sol': 'codex', 'deepseek-flash': 'deepseek' })[id] || (id.startsWith('claude-2:') ? 'claude-2' : null);
  class Settings { constructor() { this.deps = { getSession: id => sessions[id] }; } async setModel(id, m) { calls.push(['in place', id, m]); } childModel(chat) { return chat.model; } }
  class Manager {
    constructor() { this.sessionModelSettings = new Settings(); this.availableCodeModelIds = ['claude-opus-5-6']; }
    async applyModelByRestart(id, m) { if (sessions[id].isRunning) return 'busy'; calls.push(['restart', id, m]); sessions[id].model = m; return 'restarted'; }
    setAvailableCodeModels(ids) { this.availableCodeModelIds = ids; }
  }
  const m = new Manager(), s = m.sessionModelSettings, ours = chats(m, of, () => ['gpt-6-sol', 'deepseek-flash']);
  m.setAvailableCodeModels(['claude-opus-5-6', 'claude-haiku-5-5']);
  assert.deepEqual(m.availableCodeModelIds, ['claude-opus-5-6', 'claude-haiku-5-5', 'gpt-6-sol', 'deepseek-flash']);
  await s.setModel('a', 'claude-haiku-5-5'); await s.setModel('a', 'gpt-6-sol'); await s.setModel('a', 'deepseek-flash'); await s.setModel('a', 'claude-opus-5-6');
  assert.deepEqual(calls.map(c => c[0]), ['in place', 'restart', 'restart', 'restart']);
  // An engine on a further Claude account knows models only by Claude's own names, so also within the account it starts anew.
  sessions.two = { model: 'claude-2:claude-opus-5-6', backend: { kind: 'local' } };
  await s.setModel('two', 'claude-2:claude-haiku-5-5'); assert.deepEqual(calls.at(-1), ['restart', 'two', 'claude-2:claude-haiku-5-5']);
  sessions.a.isRunning = true;
  await assert.rejects(s.setModel('a', 'gpt-6-sol'), /still working/);
  await assert.rejects(s.setModel('far', 'gpt-6-sol'), /on this PC/);
  assert.equal(s.childModel(sessions.a, { model: 'gpt-6-sol' }), 'gpt-6-sol');
  assert.equal(s.childModel({ model: 'gpt-6-sol' }, { model: 'claude-haiku-5-5' }), 'claude-haiku-5-5');
  assert.equal(s.childModel(sessions.a, { model: 'made-up' }), 'claude-opus-5-6');
  assert.equal(s.childModel(sessions.a, {}), 'claude-opus-5-6');
  ours.off();
  assert.deepEqual(m.availableCodeModelIds, ['claude-opus-5-6', 'claude-haiku-5-5']);
  // The most turns of the last 30 days first.
  const now = Date.now(), old = now - 40 * 864e5, chat = (model, completedTurns, lastActivityAt = now) => ({ model, completedTurns, lastActivityAt });
  assert.deepEqual(mostUsed({ sessions: new Map([chat('a', 3), chat('b', 5), chat('a', 4), chat('c', 99, old), chat('d', 0)].entries()) }), ['a', 'b', 'd']);
  assert(!Object.hasOwn(s, 'setModel') && !Object.hasOwn(s, 'childModel') && !Object.hasOwn(m, 'setAvailableCodeModels'));
}

(async () => {
  await app();
  fs.writeFileSync(path.join(work, 'note.txt'), 'the word is PELICAN');
  fs.writeFileSync(path.join(work, 'CLAUDE.md'), 'Be short.');   // Claude Code puts it in front of what an agent is told
  await new Promise(r => fake.listen(0, '127.0.0.1', r));
  const at = 'http://127.0.0.1:' + fake.address().port, logs = [];
  const providers = {
    deepseek: { name: 'DeepSeek', url: at + '/deepseek/v1/messages', key: 'K', models: { 'deepseek-flash': 'x', 'deepseek-v4-pro': 'y' }, main: 'deepseek-flash', small: 'deepseek-flash' },
    codex: { name: 'Codex', url: at + '/codex/responses', shape: 'responses', tools: require('../plugins/Providers/providers/codex').tools, headers: () => ({ authorization: 'Bearer codex-login' }), models: { 'gpt-6-sol': 'x' }, main: 'gpt-6-sol', small: 'gpt-6-sol' },
  };
  const kept = {};
  let router = await open(providers, () => 'the-key', kept, t => logs.push(t));
  const guide = path.join(work, 'agents');
  writeAgents(guide, path.join(__dirname, '../plugins/Providers/agents-plugin'), helpers(Object.entries(providers), router.env));
  const undo = engines({ childProcess: starter }, id => Object.keys(providers).find(p => providers[p].models[id]) || null, (id, model) => router.env(id, model), guide);
  const login = { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_CODE_OAUTH_TOKEN: 'claude-login', ANTHROPIC_BASE_URL: at + '/claude' };
  const last = who => seen.filter(s => s.who === who && (s.body.tools || []).length).at(-1);   // not the small side jobs
  try {
    // 1. DeepSeek, with a tool of Claude Code's.
    const one = await turn(login, 'deepseek-flash', 'read the note', null, ['--effort', 'high']);
    assert.equal(one.result, 'deepseek done');
    let s = last('deepseek');
    assert(s.text.includes('PELICAN'), 'the tool ran and its result came along');
    assert.equal(s.headers['x-api-key'], 'the-key');
    assert(!s.headers.authorization && !s.text.includes('user_id') && !JSON.stringify(s.headers).includes(kept.secret), 'nothing of the login or the router');

    assert(!JSON.stringify(s).includes('claude-login') && s.text.includes('An agent that runs on Codex'));
    console.log('effort sent:', s.body.output_config, 'thinking:', s.body.thinking, 'keys:', Object.keys(s.body).join(' '));

    // 2. The same chat goes on with Codex.
    const two = await turn(login, 'gpt-6-sol', 'and again', one.session_id);
    assert.equal(two.result, 'codex done');
    s = last('codex');
    assert(s.text.includes('PELICAN') && s.text.includes('read the note') && s.text.includes('deepseek done'), 'Codex has the whole chat');
    assert(!s.text.includes('ds-signature'), 'without the thinking of DeepSeek');
    assert(s.body.input.some(i => i.type === 'reasoning' && i.encrypted_content === 'SECRET'), 'and its own reasoning came back');
    assert.equal(two.usage.cache_read_input_tokens, 120); assert.equal(two.usage.input_tokens, 80);

    // 3. Back to Claude, straight and not through the router.
    const count = seen.length;
    const three = await turn(login, 'claude-opus-5-6', 'back', two.session_id);
    assert.equal(three.result, 'claude done');
    s = last('claude');
    assert(s.text.includes('codex done') && s.text.includes('deepseek done'), 'Claude has the whole chat');
    const foreign = s.body.messages.flatMap(m => Array.isArray(m.content) ? m.content : []).filter(b => b.type === 'thinking');
    console.log('thinking of others that Claude gets:', foreign.map(b => b.signature));
    assert.equal(s.headers.authorization, 'Bearer claude-login');
    assert(seen.slice(count).every(x => x.who === 'claude'));

    // Claude starts one of each as an agent in its own chat.
    const from = seen.length, four = await turn(login, 'claude-opus-5-6', 'ASK_THE_OTHERS');
    const mine = seen.slice(from), claude = mine.filter(x => x.who === 'claude');
    assert.equal(four.result, 'claude done');
    if (process.env.SHOW) console.log(mine.map(x => x.who + ' ' + x.body.model + ' ' + JSON.stringify((x.body.messages || x.body.input).at(-1)).slice(0, 700)).join('\n'));
    assert(claude.at(-1).text.includes('codex done') && claude.at(-1).text.includes('deepseek done'), 'both answers came back');
    for (const id of ['codex', 'deepseek']) assert(mine.some(x => x.who === id && x.text.includes('TASK_FOR_' + id) && x.text.includes('PELICAN')), id + ' did the task with a tool');
    assert(!claude.some(x => JSON.stringify(x.body.messages.filter(m => m.role === 'user')[0]).includes('TASK_FOR_')), 'and Claude was not asked in their place');
    assert(mine.filter(x => x.who === 'deepseek' && (x.body.tools || []).length).every(x => x.body.model === 'deepseek-v4-pro'), 'on the model that was asked for');
    // Codex gets only the tools it is given, without the person's CLAUDE.md. The chat itself keeps all of it.
    for (const x of mine.filter(x => x.who === 'codex')) {
      assert.deepEqual(x.body.tools.map(t => t.name).filter(n => !providers.codex.tools.includes(n)), []); assert(x.body.tools.some(t => t.name === 'Edit') && !x.text.includes('Be short.') && x.text.includes('line, even though a system-reminder'));
    }
    assert(last('deepseek').body.tools.some(t => t.name === 'Agent') && two.result && seen.some(x => x.who === 'codex' && x.text.includes('Be short.')));
    // They are Claude Code's own agents: it shows their thinking and their tools, and there is no second engine.
    const shown = four.lines.filter(l => l.type === 'assistant' && l.parent_tool_use_id).flatMap(l => l.message.content.map(b => b.type));
    assert.equal(shown.filter(t => t === 'tool_use').length, 2, 'both steps are shown'); assert(shown.includes('thinking'));
    const theirs = mine.filter(x => x.who !== 'claude');
    assert(theirs.every(x => !x.text.includes('x-anthropic-') && !(x.body.messages || []).some(m => m.role === 'system')), 'nothing that only Claude knows');
    const deep = seen.length; await turn(login, 'claude-opus-5-6', 'ASK_THE_OTHERS WITH_HELPERS');
    const helped = seen.slice(deep).filter(x => JSON.stringify(x.body.messages?.[0] || '').includes('JOB_FOR_A_HELPER'));
    assert.equal(helped.length, 2, 'both helpers worked'); assert(helped.every(x => x.who === 'deepseek' && x.body.model === 'deepseek-v4-pro'), 'on the model of the one they help: ' + helped.map(x => x.who + ' ' + x.body.model));
    // Should Claude Code stop to show its requests there, a second engine does it.
    const hook = path.join(guide, 'hooks/agents.ts'), code = fs.readFileSync(hook, 'utf8'), blind = seen.length;
    fs.writeFileSync(hook, code.replace("origin.plugin === 'engine'", "origin.plugin === 'nobody'"));
    const five = await turn(login, 'claude-opus-5-6', 'ASK_THE_OTHERS'); fs.writeFileSync(hook, code);
    assert(five.lines.some(l => JSON.stringify(l).includes('codex done')) && five.lines.some(l => JSON.stringify(l).includes('deepseek done')), 'the second engine did it');
    assert(seen.slice(blind).some(x => x.who === 'codex' && x.text.includes('TASK_FOR_codex'))); assert(seen.slice(blind).every(x => x.who !== 'claude' || /^claude/.test(x.body.model)), 'and Claude was not even asked for their model');
    // Without the hook they fail. Claude must not answer in their name.
    const later = seen.length;
    await turn(login, 'claude-opus-5-6', 'ASK_THE_OTHERS', null, ['--settings', '{"disableAllHooks":true}']);
    const instead = seen.slice(later).filter(x => JSON.stringify(x.body.messages?.find(m => m.role === 'user') || '').includes('TASK_FOR_'));
    assert(instead.every(x => !/^claude/.test(x.body.model)), 'Claude was asked in their place');
    assert(!mine.some(x => x.who !== 'claude' && JSON.stringify(x).includes('claude-login')));

    // A chat that Anthropic's server would remember: others get no half of one, and no word of it.
    const onThread = body => fetch(router.env('deepseek', 'deepseek-flash').ANTHROPIC_BASE_URL + '/v1/messages', { method: 'POST', headers: { authorization: 'Bearer ' + kept.secret }, body: JSON.stringify({ model: 'deepseek-flash', max_tokens: 9, stream: true, messages: [{ role: 'user', content: 'hi' }], ...body }) });
    const so = seen.length, gone = await onThread({ thread: { type: 'continue', previous_message_id: 'msg_1' } }), why = await gone.json();
    assert.equal(gone.status, 404); assert.equal(why.error.type, 'not_found_error'); assert.equal(why.error.details.error_code, 'thread_not_found'); assert.equal(seen.length, so);
    const whole = await onThread({ thread: { type: 'create' }, diagnostics: { previous_message_id: null } }); await whole.text(); assert.equal(whole.status, 200); assert(!('thread' in seen.at(-1).body) && !('diagnostics' in seen.at(-1).body));

    // The app's login is on the disk and is also sent to a running engine. Neither may get as far as the router.
    const heard = [], ear = http.createServer((req, res) => { heard.push(req.headers.authorization); res.writeHead(400); res.end('{}'); });
    await new Promise(r => ear.listen(0, '127.0.0.1', r));
    undo();
    const undoEar = engines({ childProcess: starter }, () => 'codex', () => ({ ...router.env('codex', 'gpt-6-sol'), ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + ear.address().port }), guide);
    fs.writeFileSync(path.join(work, 'config/.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'sk-ant-oat01-FAKE', refreshToken: 'sk-ant-ort01-FAKE', expiresAt: Date.now() + 9e7, scopes: ['user:inference', 'user:profile'], subscriptionType: 'max' } }));
    await turn(login, 'gpt-6-sol', [{ type: 'update_environment_variables', variables: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-PUSHED' } }, { type: 'user', message: { role: 'user', content: 'hi' } }], null, ['--input-format', 'stream-json']);
    undoEar(); ear.close(); ear.closeAllConnections(); fs.rmSync(path.join(work, 'config/.credentials.json'));
    assert(heard.length); assert.deepEqual([...new Set(heard.filter(Boolean))], ['Bearer ' + kept.secret]);

    // A key left empty must not turn into the next line.
    const keys = path.join(work, 'keys'); fs.writeFileSync(keys, 'EMPTY_KEY=\nOTHER_KEY = "abc"\r\nexport THIRD_KEY=x=y\n');
    assert.deepEqual(['EMPTY_KEY', 'OTHER_KEY', 'THIRD_KEY', 'NO_KEY'].map(k => keyIn(keys, k)), ['', 'abc', 'x=y', '']);

    // What a provider says it has: a path becomes a short name, a Claude name is not taken, a dead server has nothing.
    const lister = http.createServer((q, a) => a.end(JSON.stringify({ data: [null, {}, { id: 'nomic-embed-text' }, { id: 'glm-4.6:cloud' }, { id: 'gpt-oss:120b-cloud' }, { id: 'C:\\m\\Small Model.gguf' }, { id: 'claude-x' }, { id: 'v4', name: 'Deep-V4', client_metadata: { h: { badge: { text: '1214' } } } }] })));
    await new Promise(r => lister.listen(0, '127.0.0.1', r));
    const local = { list: 'http://127.0.0.1:' + lister.address().port, models: {} };
    await look(local);
    assert.deepEqual(local.models, { 'Small-Model': 'Small Model', v4: 'Deep V4' }); assert.equal(local.real['Small-Model'], 'C:\\m\\Small Model.gguf'); assert.equal(local.versions.v4, '1214');
    // Slow is not gone: a sleeping model that is loaded again.
    const slow = http.createServer(() => {}); await new Promise(r => slow.listen(0, '127.0.0.1', r)); await look(Object.assign(local, { list: 'http://127.0.0.1:' + slow.address().port }));
    assert.equal(local.models['Small-Model'], 'Small Model'); slow.close(); slow.closeAllConnections(); local.list = 'http://127.0.0.1:' + lister.address().port;
    lister.close(); lister.closeAllConnections();
    const called = ids => shortNames(ids).map(m => m.note ? `${m.name} | ${m.note}` : m.name), Q = 'Swift-Qwen4-35B-A3B-Heretic-UD-';
    assert.deepEqual(called([Q + 'IQ4_XS-00001-of-00002', 'gpt-oss:20b', 'phi-4', 'Llama-3.3-70B-Instruct.Q4_K_M', '7B']), ['Swift Qwen4 35B | IQ4_XS', 'gpt oss 20b', 'phi 4', 'Llama 3.3 70B | Q4_K_M', '7B']);
    assert.deepEqual(called([Q + 'IQ4_XS', Q + 'Q8_0']), ['Swift Qwen4 35B A3B Heretic UD IQ4 XS | IQ4_XS', 'Swift Qwen4 35B A3B Heretic UD Q8 0 | Q8_0']);
    // What is for one of ours and not for Claude. In doubt it is, but a file is not.
    const forUs = calledBy([{ calls: ['llama'] }, {}]);
    for (const t of ['@qwen hi', ' \n@Qwen4 hi', '@qwen', '@codex: hi', '@deepseek? hi', '@deepseek-flash hi', '@local,hi', '@llama3.3 hi', '@qwen:a/b', '@QWEN\nhi']) assert(forUs(t), t);
    for (const t of ['qwen hi', 'ask @qwen', '@claude hi', '@codex.md hi', '@local/notes.md', '@local-notes/a b', '@qwen\\x', '@localhost:3000 is down', '@src/a.js', '', null, undefined]) assert(!forUs(t), String(t));

    // The name of a chat isn't asked for with such a message, by neither way. When one is missing, nothing is touched.
    const titles = [], build = path.join(work, 'build'), first = path.join(build, 'index.chunk-aa.js'); fs.mkdirSync(build, { recursive: true });
    fs.writeFileSync(first, 'exports.x=1'); fs.writeFileSync(path.join(build, 'index.chunk-bb.js'), 'exports.generateTitle=async t=>(exports.got.push(t),"T"),exports.generateTitleAndBranch=async t=>(exports.got.push(t),{title:"T",branch:"b"}),exports.got=[];');
    const cache = { [first]: { exports: {} }, b: { get exports() { throw new Error('x'); } }, c: { exports: null } };
    const namer = await titleModule(cache, require); assert(namer.got); assert.equal(await titleModule({ ...cache, d: { exports: namer } }, () => assert.fail()), namer); assert.equal(await titleModule({}, require), null);
    const titled = { sessionTitleSync: { maybeTitleViaCli: async c => titles.push(c.initialMessage) } }, plainOne = namer.generateTitle;
    assert.equal(untitled({}, namer, forUs), null); assert.equal(untitled(titled, null, forUs), null); assert.equal(namer.generateTitle, plainOne);
    const offTitles = untitled(titled, namer, forUs);
    assert.equal(await namer.generateTitle('@qwen secret'), 'Private message'); assert.deepEqual(await namer.generateTitleAndBranch('@qwen secret'), { title: 'Private message' }); assert.equal(await namer.generateTitle('fix it'), 'T'); assert.deepEqual(namer.got, ['fix it']);
    const secret = { initialMessage: '@"C:/a b.txt" @"C:/c.txt"\n@qwen secret', cliTitleWanted: 'now' }; await titled.sessionTitleSync.maybeTitleViaCli(secret); assert.equal(secret.cliTitleWanted, undefined);
    await titled.sessionTitleSync.maybeTitleViaCli({ initialMessage: 'open' }); assert.deepEqual(titles, ['open']);
    offTitles(); assert.equal(namer.generateTitle, plainOne);

    const faces = senders([['codex', { name: 'Codex', key: 'K', models: { a: 'Sol' } }], ['local', { name: 'Local', list: 'x', models: { q: 'Swift Qwen4 35B' } }], ['ollama', { name: 'Local', list: 'x', models: {} }], ['home', { name: 'Home', key: 'K', models: {} }]]);
    assert.deepEqual(['ngrok', 'My server', 'Groq', 'LM Studio'].map(n => (logoFor(n) || {}).key), [undefined, undefined, 'groq', 'lm-studio']); assert.equal(logoFor('openrouter', 'OpenRouter (OpenAI)').key, 'openrouter');
    assert.deepEqual(faces.map(f => f.name), ['Codex', 'Swift Qwen4 35B', 'Local', 'Home']);
    assert.deepEqual(faces.map(f => (/<title>(.*?)</.exec(decodeURIComponent(f.logo)) || [])[1]), ['Codex', 'Qwen', 'Ollama', undefined]); assert(!/["'()\s]/.test(faces[0].logo.replace(/['()]/g, '')) && decodeURIComponent(faces[0].logo).includes('#fff'));

    // Who wrote it is in the id, also when a stream comes in pieces, and nothing else changes.
    const through = async (text, size) => { const t = signed('local'), out = []; t.on('data', d => out.push(d)); const end = new Promise(r => t.on('end', r)), all = Buffer.from(text); for (let i = 0; i < all.length; i += size) t.write(all.subarray(i, i + size)); t.end(); await end; return Buffer.concat(out).toString(); };
    const stream = 'event: message_start\ndata: {"type":"message_start","message":{"role":"assistant","id":"chatcmpl-1","content":[]}}\n\nevent: content_block_delta\ndata: {"id":"mine","text":"h\u00e9 \u{1F600}"}\n\n';
    for (const size of [1, 7, 9999]) assert.equal((await through(stream, size)).replace(/msg_ven_local_[\w-]{36}/, 'chatcmpl-1'), stream);
    assert.match(await through(stream, 5), /"id":"msg_ven_local_/);
    for (const odd of ['', 'event: ping\n\n', 'data: {"type":"content_block_start","id":"x"}\n\n', 'x'.repeat(70000)]) assert.equal(await through(odd, 999), odd);

    // Who can be called with @, also after its model is gone.
    const plug = path.join(work, 'plug'), source = path.join(__dirname, '../plugins/Providers/agents-plugin'), calls = () => JSON.parse(fs.readFileSync(path.join(plug, 'providers.json'), 'utf8')).local.calls;
    const onPc = models => helpers([['here', { name: 'Local', list: 'x', models }]], () => ({}));
    writeAgents(plug, source, onPc({ [Q]: 'Swift Qwen4 35B' })); assert.deepEqual(calls(), ['local', 'swift', 'qwen']);
    writeAgents(plug, source, onPc({})); assert.deepEqual(calls(), ['local', 'swift', 'qwen']);
    await look(local); assert.deepEqual(local.models, {});
    // Too busy to say what it has, it still gets the messages of a chat that is on one of its models. Gone, it says so.
    providers.home = { ...local, rooms: { 'Small-Model': 64000 }, name: 'Local', url: at + '/deepseek/v1/messages' };
    const chat = () => fetch(router.env('home').ANTHROPIC_BASE_URL + '/v1/messages', { method: 'POST', headers: { authorization: 'Bearer ' + kept.secret }, body: JSON.stringify({ model: 'Small-Model', messages: [{ role: 'user', content: 'hi' }] }) });
    assert.equal((await chat()).status, 200); assert.equal(seen.at(-1).body.model, 'C:\\m\\Small Model.gguf');
    // Claude starts the model of this PC as an agent, with few tools. With no server running the agent says so.
    const homeAgents = more => writeAgents(guide, path.join(__dirname, '../plugins/Providers/agents-plugin'), helpers([['home', { ...providers.home, models: { 'Small-Model': 'x' }, ...more }]], router.env));
    const undoHome = engines({ childProcess: starter }, () => null, null, guide);
    homeAgents(); let since = seen.length;
    assert.equal((await turn(login, 'claude-opus-5-6', 'ASK_THE_LOCAL')).result, 'claude done');
    let job = seen.slice(since).filter(x => x.who === 'deepseek' && x.text.includes('TASK_FOR_local') && (x.body.tools || []).length);
    assert(job.length && job.every(x => x.body.model === 'C:\\m\\Small Model.gguf')); assert.deepEqual(job[0].body.tools.map(t => t.name).sort(), ['Bash', 'Edit', 'Glob', 'Grep', 'Read', 'Write']);
    console.log('letters sent to a local model at first:', JSON.stringify(job[0].body).length);
    assert.equal(JSON.parse(fs.readFileSync(path.join(guide, 'providers.json'), 'utf8')).local.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS, '1000000');
    homeAgents({ models: {} }); since = seen.length;
    await turn(login, 'claude-opus-5-6', 'ASK_THE_LOCAL');
    assert(seen.slice(since).every(x => x.who === 'claude') && seen.slice(since).some(x => x.text.includes('no model runs on this PC now')));
    undoHome();
    providers.home.url = local.list + '/none'; assert.match((await (await chat()).json()).error.message, /Is it running/);
    const cloud = { list: local.list, key: 'K', models: { kept: 'Kept' } };
    await look(cloud, 'k'); assert.deepEqual(cloud.models, { kept: 'Kept' });

    // 4. The router lets nobody else in, says what went wrong, and keeps its address when it starts anew.
    const url = router.env('deepseek').ANTHROPIC_BASE_URL + '/v1/messages';
    assert.equal((await fetch(url, { method: 'POST', body: '{}' })).status, 403);
    const post = (id, body) => fetch(router.env(id).ANTHROPIC_BASE_URL + '/v1/messages', { method: 'POST', headers: { authorization: 'Bearer ' + kept.secret }, body: JSON.stringify(body) });
    const bad = await post('deepseek', { model: 'deepseek-flash', messages: [{ role: 'user', content: 'FAIL_PLEASE' }] });
    assert.equal(bad.status, 400); assert.equal((await bad.json()).error.message, 'DeepSeek: no such thing');
    assert.equal((await post('__proto__', {})).status, 404);
    const opus = await post('deepseek', { model: 'claude-opus-5-6', messages: [] });
    assert.equal(opus.status, 400); assert.match((await opus.json()).error.message, /model menu/);
    const tool = (name, more) => ({ name, input_schema: { type: 'object' }, ...more });
    await (await post('codex', { model: 'claude-haiku-5-5', tools: [tool(LONG_NAME), tool('Later', { defer_loading: true }), tool('Asked', { defer_loading: true }), { type: 'web_search', name: 'web_search' }],
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] }, { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'ToolSearch', input: {} }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: [{ type: 'tool_reference', tool_name: 'Asked' }] }] }] })).json();
    s = last('codex');
    assert.equal(s.body.model, 'gpt-6-sol');
    assert.equal(s.body.tools.length, 2); assert.equal(s.body.tools[1].name, 'Asked'); assert(s.body.tools[0].name.length <= 64);
    assert.equal(s.body.input[0].content[0].image_url, 'data:image/png;base64,AAAA');
    const before = router.env('codex').ANTHROPIC_BASE_URL;
    router.close(); router = await open(providers, () => 'the-key', kept, t => logs.push(t));
    assert.equal(router.env('codex').ANTHROPIC_BASE_URL, before);
    // With its port taken it starts on another one.
    router.close(); const squatter = http.createServer(); await new Promise(r => squatter.listen(kept.port, '127.0.0.1', r));
    router = await open(providers, () => 'the-key', kept, t => logs.push(t));
    assert.notEqual(kept.port, squatter.address().port); squatter.close();
    const spaced = path.join(fs.mkdtempSync(path.join(require('os').tmpdir(), 'ven-')), 'My Data'), G = path.join(spaced, 'G'); fs.mkdirSync(path.join(G, '.claude-plugin'), { recursive: true }); fs.writeFileSync(path.join(G, '.claude-plugin/plugin.json'), '{}');
    // Turned off below another plugin's hook, ours does nothing any more.
    const under = { spawn: (f, args) => args }, off = engines({ childProcess: under }, () => null, null, G), ours = under.spawn; under.spawn = (...a) => ours(...a);
    const asked = ['C:\\claude-code\\x\\claude.exe', ['stream-json'], {}];
    assert.equal(under.spawn(...asked).length, 3); off(); assert.equal(under.spawn(...asked).length, 1);
    // Started through the app's helper, by a message: the same, once, and other messages are left alone.
    class Port { postMessage(...all) { this.got = all; } }
    const port = new Port(), offPort = engines({ childProcess: { spawn() {} }, ports: [Port.prototype] }, m => m === 'gpt-6-sol' ? 'codex' : null, () => ({ ANTHROPIC_BASE_URL: 'router' }), G);
    const start = model => ({ type: 'spawn', id: 7, command: 'C:\\claude-code\\x\\claude.exe', args: ['--output-format', 'stream-json', '--model=' + model], cwd: 'D', env: { ANTHROPIC_API_KEY: 'mine', PATH: 'p' } });
    port.postMessage(start('gpt-6-sol'), ['t']);
    assert.deepEqual(port.got[0].args.slice(-2), ['--plugin-dir', G]); assert.equal(port.got[0].env.ANTHROPIC_BASE_URL, 'router'); assert(!('ANTHROPIC_API_KEY' in port.got[0].env)); assert.equal(port.got[0].id, 7); assert.deepEqual(port.got[1], ['t']);
    port.postMessage(port.got[0]); assert.equal(port.got[0].args.filter(x => x === G).length, 1);
    port.postMessage(start('claude-opus-5-6')); assert.equal(port.got[0].env.ANTHROPIC_API_KEY, 'mine'); assert.deepEqual(port.got[0].args.slice(-2), ['--plugin-dir', G]);
    for (const other of [{ type: 'ping', seq: 1 }, 'text', undefined, { type: 'spawn', command: 'git.exe', args: [], env: {} }]) { port.postMessage(other); assert.equal(port.got[0], other); }
    offPort(); const plainStart = start('gpt-6-sol'); port.postMessage(plainStart); assert.equal(port.got[0], plainStart);
    // Started by the app's own code for Windows: one line and a list.
    const native = { startProcess(...all) { this.got = all; return 'started'; } }, offNative = engines({ childProcess: { spawn() {} }, native }, m => m === 'gpt-6-sol' ? 'codex' : null, () => ({ ANTHROPIC_BASE_URL: 'router' }), G);
    const line = model => `"C:\\Program Files\\claude-code\\2 1\\claude.exe" --output-format stream-json --append-system-prompt "say \\"--model=fake\\" C:\\\\" --model=${model}`, program = 'C:\\Program Files\\claude-code\\2 1\\claude.exe';
    const winStart = model => ({ program, commandLine: line(model), folder: 'D', environment: ['=C:=C:\\x', 'ANTHROPIC_API_KEY=mine', 'PATH=a=b', 'zed=1'], detached: true }), back = () => {};
    assert.equal(native.startProcess(winStart('gpt-6-sol'), back), 'started');
    assert.equal(native.got[0].commandLine, line('gpt-6-sol') + ` --plugin-dir "${G}"`); assert.equal(native.got[1], back); assert.equal(native.got[0].detached, true);
    assert.deepEqual(native.got[0].environment, ['=C:=C:\\x', 'ANTHROPIC_BASE_URL=router', 'CLAUDE_CODE_ENTRYPOINT=claude-desktop-3p', 'ENABLE_TOOL_SEARCH=true', 'PATH=a=b', 'VENCLAVE_ENGINE=' + program, 'zed=1']);
    native.startProcess(winStart('claude-opus-5-6'), back); assert(native.got[0].environment.includes('ANTHROPIC_API_KEY=mine') && native.got[0].commandLine.endsWith('G"'));
    const git = { program: 'C:\\git.exe', commandLine: 'git status', environment: [] }; native.startProcess(git, back); assert.equal(native.got[0], git);
    offNative(); const bare = winStart('gpt-6-sol'); native.startProcess(bare, back); assert.equal(native.got[0], bare);
    assert.deepEqual(logs, []);
    console.log('ok');
  } finally { undo(); router.close(); fake.close(); fake.closeAllConnections(); fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
})().catch(e => { console.error(e.message); process.exitCode = 1; });
