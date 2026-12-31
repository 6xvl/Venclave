// Its place is tests/pingtest.js: the sources in Claude's message box, on a stand-in page.
const assert = require('assert/strict'), fs = require('fs'), path = require('path');
const file = process.argv[2] || path.join(__dirname, '../plugins/Providers/pings.js');
const heard = {}, box = { closest: s => s === '.ProseMirror' ? box : { getAttribute: () => chat }, contains: () => true }; let chat = 'local_a', typed = '', boxes = [box];
global.document = { addEventListener: (n, f) => (heard[n] = f), removeEventListener: n => delete heard[n], querySelectorAll: () => boxes,
  createRange: () => ({ selectNodeContents() {}, setEnd() {}, toString: () => typed }) };
global.getSelection = () => ({ rangeCount: 1, anchorNode: {}, anchorOffset: 0 });
const pings = new Function(['messagebox', 'sources'].map(f => fs.readFileSync(path.join(__dirname, '../plugins/_core/Claude/Page', f + '.js'), 'utf8')).join('\n') + fs.readFileSync(file, 'utf8') + '\nreturn pings;')();
const chats = { id: 'epitaxy-sessions', fetchOptions: () => ['a chat'], vouch: () => true }, files = { id: 'ccd-files' }, windows = { id: 'desktop', fetchOptions: () => ['Spotify'], onDelete() {} }, claudes = () => [chats, files, windows];
const put = list => { box.__reactFiber$x = { memoizedProps: null, return: { memoizedProps: { mentionProviders: list }, return: null } }; return list; };
const ids = l => l.map(s => s.id + (s.trigger || ''));

const agents = [{ name: 'Swift Qwen4 35B', call: 'qwen', calls: ['local', 'swift', 'qwen'], about: 'x' }, { name: 'Codex', call: 'codex', calls: ['codex'], about: 'x' }];
let list = put(claudes()), it = pings(agents, ['local_a']);
assert.deepEqual(ids(list), ['ven-agents', 'epitaxy-sessions#', 'ccd-files', 'desktop']); assert.equal(chats.trigger, undefined); assert.equal(list[1].vouch, chats.vouch);
heard.keydown({ target: box }); assert.equal(list.length, 4);   // not twice

assert.deepEqual(list[3].fetchOptions(''), []); assert.equal(list[3].onDelete, windows.onDelete); assert.deepEqual(windows.fetchOptions(), ['Spotify']);   // no open apps under @

const rows = (text, query) => { typed = text; return list[0].fetchOptions(query).map(r => r.renderedText); };
assert.deepEqual(rows('@', ''), ['@qwen', '@codex']); assert.deepEqual(rows('@QW', 'QW'), ['@qwen']); assert.deepEqual(rows('  @lo', 'lo'), ['@qwen']); assert.deepEqual(rows('@x', 'x'), []);
assert.deepEqual(rows('look at @qw', 'qw'), []);   // only heard at the start, so not offered later
chat = 'cse_b'; assert.deepEqual(rows('@', ''), []); chat = 'local_a';   // a chat where nobody hears it

const first = list; list = put(claudes()); heard.beforeinput({ target: box }); assert.deepEqual(ids(list), ['ven-agents', 'epitaxy-sessions#', 'ccd-files', 'desktop']);   // Claude made a new one
heard.keydown({ target: { closest: () => null } }); heard.keydown({ target: {} });
it.leave(); assert.deepEqual(list, claudes()); assert.deepEqual(Object.keys(heard), []); assert.equal(first.length, 4);
box.__reactFiber$x = null; it = pings(agents, []); it.leave(); boxes = []; pings(agents, []).leave();   // a page that is built in another way
console.log('pings ok');
