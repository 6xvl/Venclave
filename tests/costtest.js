'use strict';
const assert = require('node:assert/strict');
const { price } = require('../plugins/TurnCost/prices');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, `${a} != ${b}`);
const opus = usage => price({ model: 'claude-opus-5-6', usage });
const result = opus({ input_tokens: 1000, cache_read_input_tokens: 2000, output_tokens: 500,
  cache_creation: { ephemeral_5m_input_tokens: 3000, ephemeral_1h_input_tokens: 4000 },
  server_tool_use: { web_search_requests: 2 } });
for (const [key, expected] of Object.entries({ input: .004, read: .0004, write: .047, output: .010, search: .02, dollars: .0814 })) near(result[key], expected);
near(opus({ input_tokens: 1000, speed: 'fast', inference_geo: 'us' }).dollars, .0088);
const haiku = read => price({ model: 'claude-haiku-5-5', usage: { input_tokens: 99900, cache_read_input_tokens: read, output_tokens: 200 } });
near(haiku(100).dollars, .010091);
near(haiku(101).dollars, .05045505);
assert.deepEqual(price({ model: 'unknown', usage: { input_tokens: 312000 } }), { tokens: 312000, dollars: null });
assert.equal(price({ id: 'msg_ven_codex_x', model: 'claude-opus-5-6' }).dollars, null);
const codex = n => price({ id: 'msg_ven_codex_x', model: 'gpt-6.2-sol', usage: {
  input_tokens: n, cache_read_input_tokens: 1000, cache_creation_input_tokens: 1000, output_tokens: 2000,
} });
near(codex(270000).dollars, .5626);
near(codex(270001).dollars, 1.115204);
near(price({ id: 'msg_ven_deepseek_x', model: 'deepseek-flash', usage: {
  input_tokens: 1000, cache_read_input_tokens: 1000, output_tokens: 1000,
} }).dollars, .001506);
console.log('Pricing checks passed');

const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const edge = require('./edge');
const plugin = path.resolve(__dirname, '../plugins/TurnCost');
const user = { type: 'user', message: { content: 'fixture' } };
const answer = (id, n, model = 'claude-opus-5-6', content = []) => ({ type: 'assistant', message: { id, model, content, usage: { output_tokens: n } } });
const jsonl = (...rows) => rows.map(row => JSON.stringify(row) + '\n').join('');

// Cases in which a sum was wrong without a word. Each answer and agent message here costs $4 of new input.
async function cases() {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'costcases-')), file = path.join(root, 'chat.jsonl'), folder = path.join(root, 'chat', 'subagents');
  const at = n => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
  const said = (id, n, blocks = []) => ({ type: 'assistant', timestamp: at(n), message: { id, model: 'claude-opus-5-6', content: blocks, usage: { input_tokens: 1e6, output_tokens: 0 } } });
  const asked = more => ({ type: 'user', message: { content: 'hi' }, ...more });
  const call = (id, name, input) => ({ type: 'tool_use', id, name, input });
  const back = (id, toolUseResult) => ({ type: 'user', toolUseResult, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
  const agent = (name, rows, meta, dir = folder) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, `agent-${name}.jsonl`), jsonl(...rows)); if (meta) fs.writeFileSync(path.join(dir, `agent-${name}.meta.json`), JSON.stringify(meta)); };
  const sums = async (rows, keys) => { fs.writeFileSync(file, jsonl(...rows)); const all = await require(path.join(plugin, 'count.js')).counter(file)(keys); return keys.map(k => all[k].dollars); };
  try {
    assert.deepEqual(await sums([asked(), said('m1', 1), asked({ isCompactSummary: true }), said('m2', 2)], ['m1', 'm2']), [8, 8], 'compacted in the middle');
    assert.deepEqual(await sums([asked({ origin: { kind: 'human' } }), said('m1', 1), asked({ origin: { kind: 'task-notification' } }), said('m2', 2)], ['m1']), [8], 'a background task reports in the middle');
    agent('a1', [said('x1', 2), said('m1', 1), said('x2', 12)]);
    assert.deepEqual(await sums([asked(), said('m1', 1, [call('t1', 'Agent')]), back('t1', { agentId: 'a1' }), asked(), said('m2', 11, [call('t2', 'SendMessage', { to: 'a1' })]), back('t2', { success: true, resumedAgentId: 'a1' })], ['m1', 'm2']), [8, 8], 'an agent that was sent on, and repeats a message of the chat');
    fs.rmSync(folder, { recursive: true });
    agent('a1', [said('x1', 2)]); agent('b1', [said('y1', 3)], { parentAgentId: 'a1' });
    assert.deepEqual(await sums([asked(), said('m1', 1, [call('t1', 'Agent')]), back('t1', { agentId: 'a1' })], ['m1']), [12], 'an agent of an agent');
    fs.rmSync(folder, { recursive: true });
    agent('w1', [said('z1', 2)], null, path.join(folder, 'workflows', 'wf_run1'));
    assert.deepEqual(await sums([asked(), said('m1', 1, [call('t1', 'Workflow')]), back('t1', { runId: 'wf_run1' })], ['m1']), [8], 'an agent of a workflow');
    console.log('Counting cases passed');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

async function main() {
  await cases();
  const scratch = process.env.COST_SCRATCH || path.join(require('node:os').tmpdir(), 'costtest');
  fs.mkdirSync(scratch, { recursive: true });
  const root = fs.mkdtempSync(path.join(scratch, 'fixture-'));
  const id = '00000000-0000-0000-0000-000000000001', project = path.join(root, 'project');
  const file = path.join(project, id + '.jsonl'), agents = path.join(project, id, 'subagents');
  fs.mkdirSync(agents, { recursive: true });
  const fd = fs.openSync(file, 'w');
  const filler = jsonl({ type: 'fixture', data: 'x'.repeat(65500) });
  const batch = filler.repeat(64);
  for (let i = 0; i < 50; i++) fs.writeSync(fd, batch);
  fs.writeSync(fd, jsonl(user, answer('msg_a', 1000, undefined, [{ type: 'tool_use', name: 'Agent', id: 'tool' }]),
    { type: 'user', toolUseResult: { agentId: 'agent1' }, message: { content: [{ type: 'tool_result', tool_use_id: 'tool' }] } },
    answer('msg_a', 2000), answer('msg_b', 3000, 'unknown'), user, answer('msg_c', 312000, 'unknown')));
  fs.closeSync(fd);
  fs.writeFileSync(path.join(agents, 'agent-agent1.jsonl'), jsonl(answer('msg_agent', 1000), answer('msg_agent', 2000)));
  const later = jsonl(answer('msg_c', 420000, 'unknown'));
  fs.appendFileSync(file, later.slice(0, -1));
  const worker = new Worker(path.join(plugin, 'count.js'), { workerData: root });
  let ticket = 0;
  const read = () => new Promise(resolve => {
    worker.once('message', msg => resolve(msg.result));
    worker.postMessage({ ticket: ++ticket, id, keys: ['msg_a', 'msg_b', 'msg_c'] });
  });
  const delay = monitorEventLoopDelay({ resolution: 1 });
  let totals;
  try {
    delay.enable();
    totals = await read();
    delay.disable();
    near(totals.msg_a.dollars, .08);
    near(totals.msg_a.agents, .04);
    assert.deepEqual(totals.msg_a, totals.msg_b);
    assert.equal(totals.msg_a.unknown, 3000);
    assert.equal(totals.msg_c.unknown, 312000);
    fs.appendFileSync(file, '\n');
    assert.equal((await read()).msg_c.unknown, 420000);
    console.log(`${fs.statSync(file).size} bytes; main event-loop max ${(delay.max / 1e6).toFixed(2)} ms`);
    assert.ok(delay.max < 50e6);
  } finally { await worker.terminate(); fs.rmSync(root, { recursive: true, force: true }); }

  const script = ['../_core/Claude/find.js', '../_core/Claude/Page/answers.js', 'page.js'].map(f => fs.readFileSync(path.join(plugin, f), 'utf8')).join('\n');
  const html = `<!doctype html><style>body{font:14px system-ui;padding:32px}.dark{background:#242424;color:#ddd}.light{background:#faf9f5;color:#444}[data-cds-row]{display:flex;gap:8px}.timer{display:inline-flex;color:inherit;font-variant-numeric:tabular-nums}</style>
  <main></main><script>
  const chatOf=()=> 'chat', shownWay=e=>e.way||null; let doneOnly=false;
  let longest=0;
  const raf=window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame=callback=>raf(time=>{const start=performance.now();callback(time);longest=Math.max(longest,performance.now()-start);});
  const root=document.querySelector('main');
  function mount(state='busy'){root.innerHTML='<div data-testid="assistant-message" data-turn-key="msg_a">'+(state==='busy'?'<div data-cds="TurnStatus" data-state="busy"><div data-cds-row>Showing each different hit once <span class="timer"><span>2m 26s</span></span> <span>›</span></div></div>':'<div data-cds="TurnStatus" data-state="done"><div data-cds-row>Ran a command</div></div><div data-testid="message-actions" role="toolbar" data-cds-row><time>2 minutes ago</time></div>')+'</div>'}
  const wait=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  const label=()=>document.querySelector('[data-ven-turn-cost]');
  mount();
  ${script}
  </script>`;
  const browser = await edge(html, { width: 700, height: 400, shots: scratch });
  try {
    await browser.ev('wait()');
    const height = await browser.ev('root.offsetHeight');
    await browser.ev(`window.__VenclaveTurnCost.load(${JSON.stringify([['chat', totals]])});wait()`);
    assert.equal(await browser.ev('label().textContent'), ' · $0.08+');
    assert.equal(await browser.ev('root.offsetHeight'), height);
    assert.match(await browser.ev('label().title'), /subscription isn't billed/);
    await browser.ev('document.body.className="dark"'); await browser.shot('dark');
    await browser.ev('mount("done");wait()');
    assert.equal(await browser.ev('label().textContent'), ' · $0.08+');
    await browser.ev('root.replaceChildren();wait()');
    assert.equal(await browser.ev('!!label()'), false);
    await browser.ev(`mount('done');window.__VenclaveTurnCost.load(${JSON.stringify([['chat', totals]])});wait()`);
    assert.equal(await browser.ev('label().textContent'), ' · $0.08+');
    // The last answer's time stands below all rows. Only React knows whose it is, and the rows are not in order in the page.
    const below = key => browser.ev(`root.innerHTML='<div role=feed><div data-testid="transcript-tail-actions"><div data-testid="message-actions"><button>Copy</button><time>now</time></div></div><div data-testid="assistant-message" data-turn-key="msg_a">New</div><div data-testid="assistant-message" data-turn-key="msg_c">Old</div></div>';document.querySelector('time').way=[{},{memoizedProps:{turn:{key:'msg_c'}}},{memoizedProps:{turn:${JSON.stringify(key)}}},{memoizedProps:{}}];window.__VenclaveTurnCost.load(${JSON.stringify([['chat', totals]])});wait().then(wait)`);
    await below({ key: 'msg_a' }); assert.equal(await browser.ev('label()?.textContent'), ' · $0.08+', 'the answer React names, the nearest one first');
    await browser.ev(`document.querySelector('time').way=null;mount("done");wait()`); await browser.ev(`root.innerHTML='<div data-testid="transcript-tail-actions"><div data-testid="message-actions"><button>Copy</button><time>now</time></div></div>';wait().then(wait)`);
    assert.equal(await browser.ev('!!label()'), false, 'nobody knows whose it is: no price is better than a wrong one');
    await browser.ev('mount("done");wait()');
    await browser.ev('document.body.className="light"'); await browser.shot('light');
    await browser.ev('window.__VenclaveTurnCost.leave()');
    assert.equal(await browser.ev('!!label()'), false);
    await browser.ev(`doneOnly=true;mount();${script}window.__VenclaveTurnCost.load(${JSON.stringify([['chat', totals]])});wait()`);
    assert.equal(await browser.ev('!!label()'), false);
    await browser.ev('mount("done");wait()');
    assert.deepEqual(await browser.ev('window.__VenclaveTurnCost.next()'), [['chat', ['msg_a']]]);
    await browser.ev(`window.__VenclaveTurnCost.load(${JSON.stringify([['chat', totals]])});wait()`);
    assert.equal(await browser.ev('label().textContent'), ' · $0.08+');
    // Done, and nothing moves: it asks again, for agents that go on. When the next answer runs, that is each second.
    assert.deepEqual(await browser.ev('Promise.race([window.__VenclaveTurnCost.next(), new Promise(r => setTimeout(() => r(null), 6000))])'), [['chat', ['msg_a']]]);
    await browser.ev('doneOnly=false;mount();wait()'); await browser.ev('window.__VenclaveTurnCost.next()');
    assert.deepEqual(await browser.ev('Promise.race([window.__VenclaveTurnCost.next(), new Promise(r => setTimeout(() => r(null), 1500))])'), [['chat', ['msg_a']]]);
    const max = await browser.ev('longest');
    assert.ok(max < 50);
    console.log(`Edge redraw and cleanup checks passed; longest frame callback ${max.toFixed(2)} ms`);
  } finally { browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
