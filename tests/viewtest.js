const assert = require('node:assert/strict');
const { view, measure, tokens } = require('../plugins/Providers/view');
const user = content => ({ role: 'user', content });
const assistant = content => ({ role: 'assistant', content });
const text = text => ({ type: 'text', text });
const call = id => ({ type: 'tool_use', id, name: 'Read', input: { file_path: id, options: ['x'.repeat(500)] } });
const output = (id, size) => ({ type: 'tool_result', tool_use_id: id, content: 'y'.repeat(size) });
const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA==' } };
const thinking = { type: 'thinking', thinking: 'why', signature: 'signed' };
const words = messages => messages.flatMap(m => typeof m.content === 'string' ? [m.content] : m.content.filter(b => b.type === 'text').map(b => b.text));
assert.deepEqual(view({ messages: [] }, 100), { messages: [] });
assert.throws(() => view({ messages: [user('word '.repeat(500))] }, 100), /\d+ tokens.*100/);
assert.throws(() => view({ messages: [], tools: [{ description: 'x'.repeat(500) }], system: 'a' }, 100), /100/);
const mark = { cache_control: { type: 'ephemeral' } };
const request = { system: [{ ...text('system'), ...mark }], messages: [
  user([text('compaction summary'), image]), assistant([thinking, call('a'), call('b')]),
  user([{ ...output('b', 15000), is_error: true }, output('a', 8000)]),
  assistant([text('answer')]), user(Array.from('hello', c => ({ ...text(c), ...mark })))
] };
const original = JSON.stringify(request);
const lean = view(request, 5000);
assert.equal(JSON.stringify(request), original);
assert.equal(JSON.stringify(lean).match(/cache_control/g).length, 4);
assert.match(lean.messages[0].content[1].text, /image/);
const [a,b] = lean.messages[1].content;
assert.deepEqual([a.id,b.id,a.input.file_path], ['a','b','a']);
assert.match(a.input.options[0], /500/);
const [error, ok] = lean.messages[2].content;
assert.equal(error.is_error, true);
assert.match(error.content, /Read b.*failed.*recall b/);
assert.match(ok.content, /Read a.*recall a/);
assert.ok(ok.content.length <= 160);
const newest = { messages: [user('go'), assistant([thinking,call('a'),call('b')]), user([output('a',30),output('b',50000)])] };
const fit = view(newest, 3000);
assert.deepEqual(fit.messages[1], newest.messages[1]);
assert.deepEqual(fit.messages[2].content[0], output('a',30));
assert.match(fit.messages[2].content[1].content, /shortened.*recall b/);
assert.ok(tokens(fit) <= 3000);

const messages = [user('start')];
let prefix = '', cuts = 0;
for (let i = 0; i < 200; i++) {
  const id = `id${i}`;
  messages.push(assistant([thinking,text(`answer ${i}`),call(id)]),user([output(id,5000),text(`ask ${i}`)]));
  const step = measure({ messages }, 200000);
  const bytes = JSON.stringify(step.request.messages).slice(0,-1);
  if (step.cuts === cuts) assert.ok(bytes.startsWith(prefix));
  else assert.equal(step.cuts, cuts + 1);
  prefix = bytes;
  cuts = step.cuts;
  assert.deepEqual(words(step.request.messages), words(messages));
  assert.deepEqual(step.request.messages.slice(-2), messages.slice(-2));
  assert.ok(tokens(step.request) <= 200000);
}
assert.ok(cuts > 0);
const sample = { messages: [user('start')] };
const code = 'const result = await read(file.path, 123);\n';
for (let i = 0; i < 5; i++) {
  const id = String(i);
  sample.messages.push(assistant([text('answer'), call(id)]), user([{ ...output(id, 0), content: code.repeat(6245) }]));
}
const start = performance.now();
const small = view(sample, 200000);
const ms = performance.now() - start;
assert.deepEqual(words(small.messages), words(sample.messages));
assert.ok(Math.abs(tokens(sample) - 460000) < 1000, String(tokens(sample)));
assert.ok(tokens(small) <= 170000);
console.log({ cuts, before: tokens(sample), after: tokens(small), ms });

const { test } = require('node:test');
test('preserve human and agent words inside results', () => {
  const note = '<system-reminder>Keep this</system-reminder>';
  for (const [name, content, expected, is_error] of [
    ['AskUserQuestion', 'Blue', 'Blue'],
    ['Bash', "The user doesn't want to proceed with this tool use. no writes", 'no writes', true],
    ['Read', 'x'.repeat(10000) + '\n' + note, note],
    ['Read', [text('x'.repeat(10000)), text('The user sent a new message while you were working:\nStop')], 'Stop'],
    ['Agent', [text('Final answer')], 'Final answer'],
    ['Task', 'Final report', 'Final report']
  ]) {
    const messages = [user('go'), assistant([{ ...call('a'), name }, call('b')]),
      user([{ ...output('a', 0), content, is_error }, output('b', 20000)]), assistant('done'), user('next')];
    const kept = JSON.stringify(view({ messages }, 3000).messages[2].content[0]);
    assert.ok(kept.includes(expected), name);
    assert.ok(!kept.includes('x'.repeat(1000)));
  }
});
test('a new message counts more than a long note before it', () => {
  const kept = content => view({ messages: [user('go'), assistant([call('a')]), user([{ ...output('a', 0), content }]), assistant('ok'), user('next')] }, 6000).messages[2].content[0].content;
  const said = 'The user sent a new message while you were working:\nSTOP NOW';
  const both = kept(`${'x'.repeat(20000)}\n<system-reminder>${'a1'.repeat(4000)}</system-reminder>\n<system-reminder>\n${said}\n</system-reminder>`);
  assert.ok(both.includes('STOP NOW') && !both.includes('a1a1'));
  const long = kept(`${'x'.repeat(20000)}\n${said} ${'a1'.repeat(9000)}`);
  assert.ok(long.includes('STOP NOW') && long.includes('recall has the rest') && long.length < 2300);
});
test('dense runs', () => assert.ok(tokens('a1'.repeat(9000)) >= 18000));
test('largest parallel result first', () => {
  const messages = [user('go'), assistant([call('a'),call('b')]),user([output('a',25000),output('b',6)])];
  const [large, small] = view({ messages }, 3000).messages[2].content;
  assert.match(large.content, /shortened/);
  assert.deepEqual(small, output('b',6));
});
test('unbroken letters are not prose', () => assert.ok(tokens('deadbeef'.repeat(4000)) >= 12000));
test('a file can mention messages and contain saved markers', () => {
  for (const prefix of ['// Log each user message here', 'log: <system-reminder>saved</system-reminder>',
    'log\n<system-reminder>saved</system-reminder>\nmore', 'log\nThe user sent a new message while you were working:']) {
    const content = prefix + '\n' + 'a1'.repeat(10000);
    const messages = [user('go'), assistant([call('a')]), user([{ ...output('a',0), content }]), assistant('ok'), user('next')];
    const result = view({ messages }, 3000).messages[2].content[0].content;
    // With the exact line it can't be told from a real message, so its beginning stays.
    assert.ok(result.length <= (prefix.endsWith('working:') ? 2300 : 160));
  }
});

test('existing lean and last-resort views keep their bytes', () => {
  const hash = require('node:crypto').createHash('sha256').update(JSON.stringify([lean,fit])).digest('hex');
  assert.equal(hash, '3de2cf2addf4febcc9be4680f9eba7d6d486751b592a0fb7c23f8382fd084178');
});
test('460k words into 32k, stable cut and complete tool pairs', () => {
  const chat = { system: [text('rules')], tools: [{name:'Read',input_schema:{}}], messages: [user('start')] };
  const append = (id, n) => chat.messages.push(assistant([thinking,text(code.repeat(n)),call(id)]),user([output(id,80),text('ask '+id)]));
  for (let i=0; i<200; i++) append(String(i), 126);
  const before = tokens(chat), original = JSON.stringify(chat);
  assert.ok(Math.abs(before-460000)<30000, String(before));
  let front, changes = 0;
  for (let i=0; i<=60; i++) {
    if (i) append('new'+i, 7);
    const copy = view(chat,32000), ms = copy.messages;
    if (!i) assert.equal(JSON.stringify(chat),original);
    assert.ok(tokens(copy)<=32000);
    assert.deepEqual(copy.system,chat.system);
    assert.deepEqual(copy.tools,chat.tools);
    assert.deepEqual(ms.slice(-2),chat.messages.slice(-2));
    assert.match(ms[0].content,/earlier chat.*data.*code.*recall.*goals.*decisions/i);
    if (front && front!==ms[0].content) changes++;
    front=ms[0].content;
    for (let j=1; j<ms.length; j+=2) {
      assert.equal(ms[j].role,'assistant');
      assert.equal(ms[j+1].role,'user');
      assert.equal(ms[j].content.at(-1).id, ms[j+1].content[0].tool_use_id);
    }
  }
  console.log({before,changes});
  assert.ok(changes<=5);
});
test('no preceding user; giant newest words or active results refuse', () => {
  const old = assistant('history '.repeat(30000));
  const copy = view({messages:[old,user('newest')]},32000);
  assert.ok(JSON.stringify(copy).includes('newest'));
  assert.equal(copy.messages[0].role,'user');
  assert.notEqual(copy.messages[1]?.role,'user');
  assert.throws(()=>view({messages:[user('first'),old,user('huge '.repeat(50000))]},32000),/tokens.*32000/);
  assert.throws(()=>view({messages:[user('first'),old,user('hi'),...newest.messages.slice(1)]},3000),/tokens.*3000/);
});
test('parallel replies stay with their calls even before fresh user text', () => {
  const live = [assistant([thinking,call('a'),call('b')]),user([output('a',16)]),user([output('b',16)]),user('next')];
  const ms = view({messages:[user('start'),assistant('old '.repeat(90000)),user('ask'),...live]},32000).messages;
  assert.deepEqual(ms.at(-2),live[0]);
  assert.deepEqual(ms.at(-1).content,[...live[1].content,...live[2].content,text('next')]);
});
