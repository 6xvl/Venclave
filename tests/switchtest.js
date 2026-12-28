const assert = require('node:assert/strict');
const http = require('node:http');
const { open, plain, views } = require('../plugins/Providers/router');
const { tokens } = require('../plugins/Providers/view');
const { look } = require('../plugins/Providers');
const user = content => ({ role: 'user', content });
const request = { model: 'small', max_tokens: 1000, messages: [user('keep these words')] };
const long = { ...request, messages: [...request.messages,
  { role: 'assistant', content: [{ type: 'tool_use', name: 'Read', id: 'toolu_a', input: { file_path: 'source.txt' } }] },
  user([{ type: 'tool_result', tool_use_id: 'toolu_a', content: 'test data '.repeat(3200) }]),
  { role: 'assistant', content: 'also keep this' }, user('and this')] };
const sent = [], log = [], replies = [];
const server = http.createServer(async (req, res) => {
  if (req.method === 'GET') return res.end(JSON.stringify({
    '/models': { data: [{ id: 'dir/small.gguf', meta: { n_ctx: 100000 } }] },
    '/props': { default_generation_settings: { n_ctx: 20000 } },
    '/api/ps': { models: [{ name: 'dir/small.gguf', context_length: 30000 }] },
  }[req.url]));
  let body = '';
  for await (const piece of req) body += piece;
  sent.push(body);
  const [status, value] = replies.shift() || [200, {}];
  if (Array.isArray(value)) return res.writeHead(status, { 'content-type': 'text/event-stream' }).end(value.map(e => `data: ${JSON.stringify(e)}\n\n`).join(''));
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
});

async function run() {
  const url = `http://127.0.0.1:${server.address().port}`;
  const provider = { name: 'Test', url, list: url + '/models', small: 'small' };
  for (const [runtime, expected] of [[null, 100000], ['/props', 20000], ['/api/ps', 30000]]) {
    provider.runtime = runtime;
    await look(provider);
    assert.equal(provider.rooms.small, expected);
  }
  const router = await open({ test: provider }, null, {}, line => log.push(line));
  const env = router.env('test', 'small');
  const post = (body, count = false) => fetch(env.ANTHROPIC_BASE_URL + '/v1/messages' + (count ? '/count_tokens' : ''), {
    method: 'POST', body: JSON.stringify(body), headers: { authorization: 'Bearer ' + env.ANTHROPIC_AUTH_TOKEN },
  });
  try {
    assert.equal(env.CLAUDE_CODE_MAX_CONTEXT_TOKENS, '1000000');
    assert.equal((await post(request)).status, 200);
    assert.equal(sent.pop(), JSON.stringify({ ...plain(request), model: 'dir/small.gguf' }));
    const marked = { ...request, messages: [user(Array.from('small', text => ({ type: 'text', text, cache_control: { type: 'ephemeral' } })))] };
    await post(marked);
    assert.equal(sent.pop(), JSON.stringify({ ...plain(marked), model: 'dir/small.gguf' }));
    provider.rooms.small = tokens({ ...long, model: 'dir/small.gguf' }) + 500;
    await post({ ...long, model: 'claude-haiku' });
    const lean = sent.pop();
    for (const word of ['keep these words', 'also keep this', 'and this', 'Read source.txt']) assert.ok(lean.includes(word), word);
    assert.doesNotMatch(lean, /recall|test data/);
    assert.match(log[0], /^small \d+ \d+$/);
    assert.equal((await (await post(long, true)).json()).input_tokens, tokens(JSON.parse(lean)));
    await post({ ...long, tools: [{ name: 'mcp__recall__recall', input_schema: {} }] });
    assert.match(sent.pop(), /recall toolu_a/);
    const bad = await post({ ...request, messages: [user('letters '.repeat(10000))] });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error.message, /by about \d+ tokens.*more room/);
    const broken = structuredClone(long);
    broken.messages[2].content[0].tool_use_id = 'a'.repeat(300);
    assert.match((await (await post(broken)).json()).error.message, /Could not prepare/);
    assert.equal(sent.length, 0);
    provider.rooms.small = 20000;
    replies.push([400, { error: { type: 'invalid_request_error', message: 'context length' } }]);
    assert.equal((await post(long)).status, 400);
    assert.equal(sent.length, 1);
    replies.push([400, { error: { type: 'exceed_context_size_error', n_ctx: 8000 } }]);
    assert.equal((await post(long)).status, 200);
    assert.equal(sent.length, 3);
    assert.equal(sent[2], lean);
    await post(long);
    assert.equal(sent.pop(), lean);
    provider.models.other = 'other';
    provider.shape = 'responses';
    const other = { ...long, model: 'other', max_tokens: 50000 };
    const error = { code: 'context_length_exceeded' };
    replies.push([200, [{ type: 'response.created' }, { type: 'response.failed', response: { error } }]], [400, { error }]);
    const failed = await post(other);
    assert.equal(failed.status, 400);
    assert.match((await failed.json()).error.message, /more room/);
    assert.equal(sent.length, 5);
    assert.match(sent[3], /test data/);
    assert.doesNotMatch(sent[4], /test data/);
    delete provider.shape;
    provider.models.third = 'third';
    const third = { ...long, model: 'third', max_tokens: 32000 };
    replies.push([200, [{ type: 'error', error: { type: 'request_too_large' } }]], [413, {}]);
    const twice = await post(third);
    assert.equal(twice.status, 400);
    assert.equal(sent.length, 7);
    assert.equal(JSON.parse(sent[5]).max_tokens, 8000);
    assert.doesNotMatch(sent[6], /test data/);
    replies.push([400, { error: { type: 'invalid_request_error', message: 'prompt is too long' } }]);
    assert.doesNotMatch(await (await post(request)).text(), /prompt is too long/);
    assert.equal(sent.length, 8);
    assert.ok(log.every(line => /^(small|other|third) \d+ \d+$/.test(line)));
    provider.rooms.small = 100000;
    const fits = { ...request, messages: [user('word '.repeat(19000))] };
    const restarted = (await post(fits)).status;
    replies.push([413, {}]);
    assert.equal((await post(third)).status, 200);
    assert.match(sent.at(-2), /test data/);
    assert.doesNotMatch(sent.at(-1), /test data/);
    const after413 = (await post({ ...fits, model: 'third' })).status;
    provider.models.restart = 'restart';
    provider.rooms.restart = 128000;
    replies.push([400, { error: { type: 'exceed_context_size_error', n_ctx: 8192 } }]);
    const large = { ...long, model: 'restart', max_tokens: 32000 };
    const before = sent.length;
    const retry = (await post(large)).status;
    assert.deepEqual({ restarted, after413, retry, attempts: sent.length - before },
      { restarted: 200, after413: 200, retry: 200, attempts: 2 });
    const second = JSON.parse(sent.at(-1));
    assert.equal(second.max_tokens, 2048);
    assert.ok(tokens(second) + second.max_tokens <= 8192);
    await post(large);
    assert.deepEqual(JSON.parse(sent.at(-1)), second);
    provider.rooms.restart = 40000;
    await post(large);
    const roomy = JSON.parse(sent.at(-1));
    assert.equal(roomy.max_tokens, 32000, 'the old limit is forgotten, and both fit');
    assert.ok(tokens(roomy) + roomy.max_tokens <= 40000);
    provider.models.wide = 'wide';
    provider.rooms.wide = 1048576;
    const tiny = { ...fits, model: 'wide', max_tokens: 393216, messages: [user('hi')] };
    await post(tiny);
    assert.equal(JSON.parse(sent.at(-1)).max_tokens, 393216, 'what fits is not made smaller');
    provider.rooms.small = 32000;
    const spoken = { model:'small', max_tokens:1024, messages:[user('voice'), {role:'assistant',content:'yes'}, user('again')] };
    for (const model of ['small','claude-haiku']) {
      assert.equal((await post({ ...spoken, model })).status, 200);
      assert.equal(sent.at(-1), JSON.stringify({ ...spoken, model:'dir/small.gguf' }));
    }
    const overflow = { ...request, max_tokens:32000, messages:[user('first'),
      { role:'assistant',content:'old '.repeat(50000) },user('newest')] };
    assert.equal((await post(overflow)).status,200);
    const packed = JSON.parse(sent.at(-1));
    assert.match(sent.at(-1),/Earlier chat data/);
    assert.equal(packed.max_tokens,8000);
    assert.ok(tokens(packed)+packed.max_tokens <= 32000);
    assert.equal((await (await post(overflow,true)).json()).input_tokens,tokens(packed));
    const inline = { ...overflow, messages: [user('start'), { role:'assistant', content:'A'.repeat(55000) }, user('end')] };
    const beforeFailure = sent.length;
    const compacter = require('../plugins/Providers/brief'), saved = compacter.brief;
    try {
      compacter.brief = () => { throw new Error('internal'); };
      assert.match((await (await post(inline)).json()).error.message,/Could not prepare/);
      compacter.brief = () => 'large '.repeat(50000);
      assert.match((await (await post(inline)).json()).error.message,/more room/);
      assert.equal(sent.length,beforeFailure);
    } finally { compacter.brief = saved; }
    await workerCases(provider);
    console.log('switchtest passed');
  } finally { router.close(); }
}
server.listen(0, '127.0.0.1', () => run().finally(() => server.close()));

async function workerCases(provider) {
  const threads = require('node:worker_threads'), Real = threads.Worker, later = global.setTimeout;
  let mode, started = 0, terminated = 0, transferred = 0, idle, began;
  threads.Worker = class extends Real {
    constructor(...args) { super(...args); started++; }
    terminate() { terminated++; return super.terminate(); }
    postMessage(job, list) {
      if (job.raw) {
        assert.ok(job.raw instanceof ArrayBuffer && list[0] === job.raw);
        if (mode === 'die') return this.terminate();
        if (mode === 'throw') throw new Error('worker fault');
        if (mode === 'hang') { began?.(); return; }
      }
      super.postMessage(job, list);
      if (job.raw) { assert.equal(job.raw.byteLength, 0); transferred++; }
    }
  };
  const deadlines = [];
  let expire, submitted;
  global.setTimeout = (fn, ms, ...args) => {
    if (mode === 'hang' && ms === 15000) { deadlines.push(fn); submitted?.(); }
    if (mode === 'hang' && ms === 5000) expire = fn;
    if (ms === 180000) idle = fn;
    return later(fn, ms === 5000 && mode === 'hang' ? 150 : ms === 15000 && mode === 'hang' ? 700 : ms, ...args);
  };
  const r = await open({ test: provider }, null, {}, () => {}), env = r.env('test', 'small');
  const send = (text, chat, signal, large = true) => fetch(env.ANTHROPIC_BASE_URL + '/v1/messages', {
    method:'POST', signal, headers: { authorization:'Bearer ' + env.ANTHROPIC_AUTH_TOKEN, 'x-claude-code-session-id':chat },
    body:JSON.stringify({ ...request, metadata:large ? 'x'.repeat(90000) : '', messages:[user(text)] }),
  });
  try {
    await send('inline','a',undefined,false);
    assert.equal(started,0);
    await Promise.all([send('first','a'),send('other','b'),send('second','a',undefined,false)]);
    assert.equal(started,1);
    assert.equal(transferred,2);
    const recent = sent.slice(-3).map(x => JSON.parse(x).messages[0].content);
    assert.ok(recent.includes('other') && recent.indexOf('first') < recent.indexOf('second'));
    assert.equal(sent.at(-3),JSON.stringify({ ...request, model:'dir/small.gguf', messages:[user(recent[0])] }));
    idle();
    assert.equal(terminated,1);
    for (mode of ['die','throw','hang']) {
      const n = sent.length, answer = await send('blocked','a');
      assert.equal(answer.status,400);
      if (mode === 'hang') assert.match((await answer.clone().json()).error.message,/\b5 seconds/);
      assert.match((await answer.json()).error.message,/Nothing was sent/);
      assert.equal(sent.length,n);
    }
    {
      const small = views(100), signal = new AbortController().signal, options = () => ({}), left = [];
      const put = bytes => { const job = small.submit(new ArrayBuffer(bytes), options, signal); left.push(job.catch(e => e)); return job; };
      put(500); put(500); // one runs, and one may always wait, however big
      await assert.rejects(put(1), { status: 429 });
      small.close();
      await Promise.all(left);
    }
    deadlines.length = 0;
    async function enqueue(chat, signal) {
      const ready = new Promise(resolve => { submitted = resolve; });
      const response = send(chat,chat,signal);
      await ready;
      return { response };
    }
    const blocked = await enqueue('stall');
    const waitingController = new AbortController();
    const dropped = await enqueue('drop',waitingController.signal);
    const late = await enqueue('late');
    const next = await enqueue('next');
    const last = await enqueue('last');
    const helpers = [];
    for (let i = 0; i < 28; i++) helpers.push(await enqueue(`helper ${i}`));
    assert.equal((await send('full','full')).status,429);
    waitingController.abort();
    await assert.rejects(dropped.response,{name:'AbortError'});
    deadlines[2]();
    assert.match((await (await late.response).json()).error.message,/15 seconds/);
    const saved = await enqueue('saved');
    const extra = await enqueue('extra');
    mode = null;
    expire();
    assert.match((await (await blocked.response).json()).error.message,/5 seconds/);
    for (const job of [next,last,...helpers,saved,extra]) assert.equal((await job.response).status,200);
    assert.deepEqual(sent.slice(-32).map(s=>JSON.parse(s).messages[0].content),['next','last',...helpers.map((_,i)=>`helper ${i}`),'saved','extra']);
    mode = 'hang';
    const controller = new AbortController(), n = sent.length;
    const waiting = new Promise(resolve => { began = resolve; });
    const pending = send('cancelled','a',controller.signal);
    await waiting;
    const recovery = await enqueue('recovered');
    mode = null;
    controller.abort();
    await assert.rejects(pending, {name:'AbortError'});
    mode = null;
    assert.equal((await recovery.response).status,200);
    assert.equal(sent.length,n+1);
    assert.equal(JSON.parse(sent.at(-1)).messages[0].content,'recovered');
  } finally {
    const n = terminated;
    r.close();
    threads.Worker = Real;
    global.setTimeout = later;
    assert.equal(terminated,n+1);
  }
}
