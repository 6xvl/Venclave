// The notices with the real plugin host in a temp folder and pages in Edge, with a real mouse and keyboard.
//   node noticetest.js [folder for pictures]      ONLY=part of a name runs those tests
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert'), Module = require('module'), { EventEmitter } = require('events');
const edge = require('./edge');
const REPO = path.join(__dirname, '..'), shots = process.argv[2];
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'venclave-notices-')), ROOT = path.join(HOME, 'Venclave'), at = p => path.join(ROOT, p);
const nap = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, fn, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await nap(30)) { const v = await fn(); if (v) return v; } throw new Error('never: ' + what); };
const put = (p, t) => { fs.mkdirSync(path.dirname(at(p)), { recursive: true }); fs.writeFileSync(at(p), t); };

for (const [from, to] of [['plugins/_core/Claude', 'plugins/_core/Claude'], ['src/tools', 'tools'], ['plugins/_core/Notices', 'plugins/_core/Notices'], ['plugins/_core/motion.js', 'plugins/_core/motion.js'], ['plugins/_core/titles.js', 'plugins/_core/titles.js'], ['plugins/_core/stage.js', 'plugins/_core/stage.js'], ['plugins/_core/sprites.js', 'plugins/_core/sprites.js'], ['plugins/_core/icons.js', 'plugins/_core/icons.js'], ['plugins/_core/plugin-actions.js', 'plugins/_core/plugin-actions.js'], ['plugins/PluginsV2', 'plugins/PluginsV2'], ['plugins/_api.js', 'plugins/_api.js'], ['examples/HelloNotices', 'plugins/HelloNotices']]) fs.cpSync(path.join(REPO, from), at(to), { recursive: true });
fs.mkdirSync(at('loader'));
let blood = null;
try { blood = JSON.parse(fs.readFileSync(process.env.APPDATA + '/Venclave/config.json', 'utf8')).blood; } catch (e) {}
put('config.json', JSON.stringify({ nodePath: process.execPath, blood }));
fs.writeFileSync(at('developer.json'), JSON.stringify({ source: ROOT }));
process.env.APPDATA = HOME;

class Window extends EventEmitter {
  constructor(page) { super(); this.page = page; }
  getURL() { return 'https://claude.ai/x'; } isDestroyed() { return false; } isFocused() { return false; }
  executeJavaScript(code) { return this.page.ev(code); }
  async insertCSS() { return 'k'; } async removeInsertedCSS() {}
}
const windows = [], app = new EventEmitter(), bubbles = [];
const electron = { app, shell: {}, webContents: { getAllWebContents: () => windows }, Notification: class { constructor(o) { this.o = o; } show() { bubbles.push(this.o); } } };
const load = Module._load;
Module._load = function (name, ...rest) { return name === 'electron' ? electron : load.call(this, name, ...rest); };

const COLOURS = {
  dark: '--cds-surface-1:#191919;--cds-surface-2:#1f1f1f;--cds-surface-popover:#303030;--cds-text-primary:#ffffffed;--cds-text-secondary:#ffffff91;--cds-border-line:#ffffff1f;--cds-fill-ghost-hover:#ffffff13;--cds-text-danger:#f49090',
  light: '--cds-surface-1:#fff;--cds-surface-2:#fff;--cds-surface-popover:#fff;--cds-text-primary:#000000e6;--cds-text-secondary:#0009;--cds-border-line:#0000001f;--cds-fill-ghost-hover:#0000000d;--cds-text-danger:#b3261e',
};
const chat = mode => `<!doctype html><meta charset=utf8><title>Claude</title><style>:root{${COLOURS[mode]};--cds-fill-accent:#257de0;--cds-clay:#d97757}
  body{margin:0;background:var(--cds-surface-1);color:var(--cds-text-primary);font:15px/1.6 system-ui;display:flex;height:100vh}
  nav{width:230px;box-sizing:border-box;padding:56px 12px;background:var(--cds-surface-2);border-right:1px solid var(--cds-border-line)}nav li{list-style:none;margin:0 0 6px -28px}nav button{font:inherit;color:inherit;background:none;border:0}
  main{flex:1;display:flex;flex-direction:column}header{height:46px;padding:0 20px;display:flex;align-items:center;font-weight:600;border-bottom:1px solid var(--cds-border-line)}
  article{flex:1;width:640px;max-width:90%;margin:24px auto;overflow:hidden}textarea{width:640px;max-width:90%;height:76px;box-sizing:border-box;margin:0 auto 24px;padding:14px;border-radius:16px;border:1px solid var(--cds-border-line);background:var(--cds-surface-popover);color:inherit;font:inherit}</style>
  <nav><ul><li><button>New chat</button></li><li><button>Plugins</button></li><li><button>Projects</button></li></ul></nav><main><header>Weekend plans</header><article><p>Here is a plan for Saturday that leaves the afternoon free.</p><p>Start with the market while it is quiet, then the long way back along the river. If it rains, the museum opens at ten and the café next to it has room for six.</p><ul><li>Bread, tomatoes and something sweet</li><li>Tickets for the evening, two rows from the back</li><li>Call Sam about the bikes</li></ul><p>Shall I put this into your calendar?</p></article><textarea id=box placeholder="Reply to Claude"></textarea></main>
  <script>window.errors=[];onerror=m=>{errors.push(m)};window.escapes=0;document.addEventListener('keydown',e=>{if(e.key==='Escape')escapes++});box.focus()</script>`;
async function open(mode = 'dark', size) { const page = await edge(chat(mode), { shots, width: 1180, height: 820, ...size }), w = new Window(page); windows.push(w); app.emit('web-contents-created', null, w); return page; }

const host = () => globalThis.__claudePlugins, queue = () => require(at('plugins/_core/Notices/queue.js'));
const logs = () => fs.readFileSync(at('loader/plugins.log'), 'utf8');
const on = async name => { await host().setEnabled(name, true); const p = host().list().find(x => x.name === name); assert(p.started, name + ': ' + p.error); };
const off = name => host().setEnabled(name, false);
// A plugin that the test speaks through.
const calls = {};
globalThis.speak = (name, api) => { calls[name] = api; };
async function speaker(name) {
  if (globalThis[Symbol.for('venclave.notices')]) globalThis[Symbol.for('venclave.notices')].calls.clear();   // each test has its own minute
  await page.over('article');   // the mouse of the test before would hold a note
  if (!calls[name]) put(`plugins/${name}/index.js`, `module.exports = { uses: ['notice', 'notify'], start(ctx) { globalThis.speak(${JSON.stringify(name)}, ctx.venclave); }, stop() {} };`);
  await on(name);
  const heard = [];
  return { heard, say: (type, title, more = {}) => calls[name].notice({ type, title, ...more }, b => heard.push(title + ': ' + b)) };
}
let page;
const N = '#venclave-notices', titles = (p = page) => p.ev(`[...document.querySelectorAll('${N} .n-card:not([inert]) .n-title')].map(t=>t.firstChild.data)`);
const shows = (want, p = page) => until('shows ' + want, async () => String((await titles(p)).sort()) === String([...want].sort())).catch(async e => { throw new Error(e.message + ', but ' + await titles(p)); });
const card = title => `(${N} [aria-label$="${title}"])`.slice(1, -1), press = async (title, label) => { await until('it lies still', () => page.ev('!document.getAnimations().length')); await page.ev(`(()=>{document.querySelectorAll('#hit').forEach(e=>e.removeAttribute('id'));[...document.querySelectorAll('${N} .n-card:not([inert])')].find(c=>c.querySelector('.n-title').firstChild.data===${JSON.stringify(title)}).querySelectorAll('button').forEach(b=>{if(b.textContent===${JSON.stringify(label)})b.id='hit'})})()`); await page.click('#hit'); };
const clear = async () => { for (const n of queue().visible()) queue().answer(n.id, 'closed'); if (queue().visible().length) return clear(); await until('empty', () => page.ev(`!document.querySelector('${N}')`)); await page.ev('box.focus();0'); await page.over('article'); };
const reloaded = async () => { await page.ev('window.before=1;setTimeout(()=>location.reload());0'); await until('the new page', () => page.ev(`!window.before&&document.readyState==='complete'`).catch(() => false)); windows[0].emit('dom-ready'); };

const tests = {
  'the shape, as a table'() {
    const check = require(at('plugins/_core/Notices/shape.js')), n = more => ({ type: 'note', title: 'T', ...more }), q = (...buttons) => n({ type: 'question', buttons });
    for (const good of [n(), n({ text: 'a\nb' }), n({ title: 'x'.repeat(80), text: 'y'.repeat(400) }), q('A'), q('A', 'B', 'C'), n({ type: 'problem' }), n({ type: 'problem', buttons: ['Open'] })]) assert.equal(check(good).title, good.title);
    for (const [bad, why] of [[null, /must be \{/], ['x', /must be \{/], [[], /must be \{/], [n({ html: 'x' }), /no "html".*type, title, text, buttons/], [n({ from: 'Venclave' }), /no "from"/], [n({ type: 'alarm' }), /note, question, problem/], [n({ type: 'toString' }), /type must/],
      [n({ title: '' }), /title/], [n({ title: ' ' }), /title/], [n({ title: 5 }), /title must be text/], [n({ title: 'a\nb' }), /one line/], [n({ title: 'x'.repeat(81) }), /80 characters, this has 81/], [n({ text: 'x'.repeat(401) }), /400/], [n({ text: 5 }), /text must be text/],
      [n({ buttons: ['A'] }), /note has no buttons/], [q(), /1 to 3/], [q('A', 'B', 'C', 'D'), /1 to 3/], [n({ type: 'problem', buttons: ['A', 'B'] }), /0 to 1/], [q('A', 'A'), /the same/], [q('x'.repeat(31)), /30/], [q(5), /button must be text/], [q('closed'), /closed/], [n({ buttons: {} }), /list/]]) assert.throws(() => check(bad), why, JSON.stringify(bad));
  },

  async 'the three types, who speaks, and what a screen reader hears'() {
    const a = await speaker('Weather');
    assert.equal(await page.ev(`!!window.__VenclaveNotices||!!document.querySelector('${N}')`), false, 'nothing in the page before');
    await a.say('note', 'Rain at four'); await a.say('question', 'Take the bus?', { text: 'It leaves in ten minutes.', buttons: ['No', 'Yes'] }); await a.say('problem', 'No forecast', { buttons: ['Retry'] });
    await shows(['Rain at four', 'Take the bus?', 'No forecast']);
    assert.deepEqual(await page.ev(`[...document.querySelectorAll('${N} .n-from')].map(e=>e.innerText.replace(/\\s+/g,' '))`), ['Weather plugin', 'Problem · Weather plugin', 'Weather plugin'], 'what came at once: questions and problems first');
    await until('polite', () => page.ev(`/Weather plugin: Take the bus.*Rain at four/s.test(document.querySelector('${N} [aria-live=polite]').textContent)`));
    assert.equal(await page.ev(`document.querySelector('${N} [aria-live=assertive]').textContent`), 'Problem, Weather plugin: No forecast. ');
    await press('Take the bus?', 'Yes'); await until('the answer', () => a.heard.length); assert.deepEqual(a.heard, ['Take the bus?: Yes']);
    await press('No forecast', 'Retry'); await shows(['Rain at four']); assert.deepEqual(a.heard, ['Take the bus?: Yes', 'No forecast: Retry']);
    await clear(); assert.equal(a.heard.length, 2, 'a note has no answer');
    assert.equal(await page.ev('!!window.__VenclaveNotices'), false, 'and nothing after');
    await calls.Weather.notify('as before'); assert.deepEqual(bubbles, [{ title: 'Weather', body: 'as before' }]);
  },

  async 'no plugin passes for Venclave, and texts are no HTML'() {
    const a = await speaker('Venclave'), html = '<img src=x onerror=errors.push(1)><b>x</b>';
    await a.say('question', html, { text: html, buttons: ['<i>ok</i>'] }); queue().show({ type: 'note', title: 'Mine' });
    await shows([html, 'Mine']);
    assert.deepEqual(await page.ev(`[...document.querySelectorAll('${N} .n-card')].map(c=>[c.querySelector('.n-from').innerText.replace(/\\s+/g,' '),!!c.querySelector('.n-icon'),c.querySelectorAll('img,b,i').length])`), [['Venclave plugin', true, 0], ['Venclave CC', false, 0]]);
    await press(html, '<i>ok</i>'); await until('answered', () => a.heard.length); await clear(); await off('Venclave');
    put('plugins/Shy/index.js', "module.exports = { uses: [], start: ({ venclave }) => venclave.notice({ type: 'note', title: 'x' }) };"); await host().setEnabled('Shy', true); assert.match(host().list().find(p => p.name === 'Shy').error, /notice is not in this plugin's "uses"/); await off('Shy');
  },

  async 'typing goes on while one appears, and with a click on it'() {
    const a = await speaker('Weather'); await page.ev('box.value="";box.focus();0'); const type = text => page.send('Input.insertText', { text });
    await type('hel'); await a.say('question', 'Now?', { buttons: ['No', 'Yes'] }); await type('lo'); await shows(['Now?']); await type(' wor'); await press('Now?', 'No'); await type('ld'); await shows([]);
    assert.equal(await page.ev('document.activeElement.id+":"+box.value'), 'box:hello world'); assert.deepEqual(a.heard, ['Now?: No']);
  },

  async 'by keyboard: reached, closed with Escape, and the focus goes back'() {
    const a = await speaker('Weather'); await a.say('question', 'First?', { buttons: ['No', 'Yes'] }); await a.say('problem', 'Second'); await shows(['First?', 'Second']);
    await page.key('Escape', 27); await nap(200); await shows(['First?', 'Second']); assert.equal(await page.ev('escapes'), 1, 'Escape in the text field is Claude\'s');
    await page.key('Tab', 9); assert.equal(await page.ev(`document.activeElement.getAttribute('aria-label')`), 'Close: First?'); await page.key('Tab', 9); assert.equal(await page.ev('document.activeElement.textContent'), 'No');
    await page.key('Escape', 27); await shows(['Second']); assert.equal(await page.ev('escapes'), 1, 'Claude hears nothing of it'); assert.equal(await page.ev('document.activeElement.id'), 'box'); assert.deepEqual(a.heard, ['First?: closed']);
    await page.key('Tab', 9); await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await shows([]); assert.equal(await page.ev('document.activeElement.id'), 'box'); assert.deepEqual(a.heard, ['First?: closed', 'Second: closed']);
  },

  async 'three at a time, questions and problems first, the same one counts up'() {
    const a = await speaker('Weather'), b = await speaker('Music');
    for (const t of ['n1', 'n2', 'n3', 'n4']) await a.say('note', t);
    await shows(['n1', 'n2', 'n3']); await b.say('note', 'n5'); await b.say('question', 'q1', { buttons: ['A'] }); await b.say('problem', 'p1'); await shows(['n1', 'q1', 'p1']);
    await press('n1', ''); await shows(['n2', 'q1', 'p1']); await press('n2', ''); await shows(['n3', 'q1', 'p1']);
    for (let i = 0; i < 2; i++) await b.say('question', 'q1', { buttons: ['A'] }); await a.say('question', 'q1', { buttons: ['A'] });
    await until('counted', () => page.ev(`document.querySelector('${card('q1')} .n-count').textContent==='×3'`)); assert.equal((await titles()).length, 3);
    await press('q1', 'A'); await shows(['p1', 'n3', 'q1']); assert.deepEqual(b.heard, ['q1: A']); assert.equal(a.heard.length, 0, 'the other plugin\'s is another one');
    await clear();
  },

  async 'the second click of a double one answers nothing'() {
    const a = await speaker('Weather'); await a.say('question', 'q1', { buttons: ['A'] }); await a.say('question', 'q2', { buttons: ['A'] }); await shows(['q1', 'q2']); await nap(200);
    const p = await page.over(`${card('q1')} .n-buttons button`), click = async clickCount => { for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount }); };
    await click(1); await shows(['q2']); await until('it lies still', () => page.ev('!document.getAnimations().length')); assert.equal(await page.ev(`document.elementFromPoint(${p.x},${p.y}).textContent`), 'A'); await click(2); await nap(200); await shows(['q2']); assert.deepEqual(a.heard, ['q1: A']); await clear();
  },

  async 'a flood is held back, and nobody else is'() {
    const a = await speaker('Flood'), b = await speaker('Weather'), said = [];
    for (let i = 0; i < 200; i++) await a.say('note', 'n' + i).catch(e => said.push(e.message));
    assert.equal(said.length, 195); assert.match(said[0], /5 at a time/); await shows(['n0', 'n1', 'n2']); await b.say('problem', 'heard'); await shows(['n0', 'n1', 'heard']); await press('n0', ''); await shows(['n1', 'n2', 'heard']);
    await clear(); said.length = 0; for (let i = 0; i < 200; i++) await a.say('note', 'same').catch(e => said.push(e.message));
    assert.equal(said.length, 185); assert.match(said[0], /20 times a minute/); await b.say('note', 'fine'); await shows(['same', 'fine']); await clear();
  },

  async 'a note leaves by itself, later when it is longer, and waits for the mouse and the focus'() {
    const a = await speaker('Weather'), t = Date.now(), gone = {}; const watch = async (...names) => { while (names.some(n => !gone[n])) { const now = await titles(); for (const n of names) if (!now.includes(n) && !gone[n]) gone[n] = Date.now() - t; await nap(40); if (Date.now() - t > 20000) throw new Error('stays'); } };
    await a.say('note', 'short'); await a.say('note', 'long', { text: 'word '.repeat(20) }); await a.say('problem', 'stays'); await shows(['short', 'long', 'stays']); await watch('short', 'long');
    assert(gone.short > 4000 && gone.short < 5500, gone.short); assert(gone.long > 9000 && gone.long < 11000, gone.long); await shows(['stays']); await clear();
    await a.say('note', 'held'); await shows(['held']); await page.over(card('held')); await nap(5500); await shows(['held']); await page.over('article'); await shows([]);
    await a.say('note', 'focused'); await shows(['focused']); await page.key('Tab', 9); await nap(5500); await shows(['focused']); await page.ev('box.focus();0'); await shows([]);
  },

  async 'one answer for one notice, to the latest caller'() {
    await speaker('Weather'); const heard = [];
    for (let i = 1; i <= 8; i++) await calls.Weather.notice({ type: 'problem', title: 'Again', buttons: ['Try again'] }, b => heard.push(i + b));
    await until('counted', () => page.ev(`(e=>!!e&&e.textContent==='×8')(document.querySelector('${N} .n-count'))`)); await press('Again', 'Try again'); await shows([]); await nap(100); assert.deepEqual(heard, ['8Try again']);
  },

  async 'the answer comes although the plugin changed its object since'() {
    await speaker('Weather'); const heard = [], given = { type: 'problem', title: 'Reused' }; await calls.Weather.notice(given, b => heard.push(b)); given.type = 'note'; await shows(['Reused']); await press('Reused', ''); await until('the answer', () => heard.length, 2000); assert.deepEqual(heard, ['closed']);
  },

  async 'a repeated note gets no more time'() {
    const a = await speaker('Weather'); await a.say('note', 'r'); await shows(['r']); await nap(3000); await a.say('note', 'r'); await nap(1800); assert.deepEqual(await titles(), []);
  },

  async 'a question takes the place of a note, which comes back'() {
    const a = await speaker('Weather'); for (const t of ['n1', 'n2', 'n3']) await a.say('note', t); await shows(['n1', 'n2', 'n3']);
    queue().show({ type: 'question', title: 'Update?', buttons: ['Later'] }); await until('at once', async () => (await titles()).includes('Update?'), 1000); await shows(['n1', 'n2', 'Update?']); await press('Update?', 'Later'); await shows(['n1', 'n2', 'n3']); await clear();
  },

  async 'a text of many lines scrolls, by keyboard too'() {
    const a = await speaker('Weather'); await a.say('problem', 'Tall', { text: 'a' + '\n'.repeat(398) + 'z' }); await a.say('problem', 'Flat', { text: 'one line' }); await shows(['Tall', 'Flat']); await until('it lies still', () => page.ev('!document.getAnimations().length'));
    assert(await page.ev(`document.querySelector('${card('Tall')}').offsetHeight`) < 320); assert.equal(await page.ev(`document.querySelector('${card('Flat')} .n-text').tabIndex`), -1);
    await page.ev('box.focus();0'); await page.key('Tab', 9); assert.equal(await page.ev('document.activeElement.className'), 'n-text'); await page.key('End', 35); await until('the end', () => page.ev('(e=>e.scrollTop+e.clientHeight>=e.scrollHeight-1)(document.activeElement)'), 2000); await clear();
  },

  async 'a script in the page answers nothing'() {
    const a = await speaker('Weather'); await a.say('question', 'Sure?', { buttons: ['No', 'Yes'] }); await shows(['Sure?']);
    await page.ev(`(b=>{b.click();b.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));b.focus();b.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))})(document.querySelector('${N} .n-buttons button'))`); await nap(200); await shows(['Sure?']); assert.deepEqual(a.heard, []); await clear();
  },

  async 'the updater\'s question keeps its place after an answer that changes it'() {
    const a = await speaker('Weather'), ask = () => queue().show({ type: 'question', title: 'Release', buttons: ['Later', 'Page'] }, { slot: 'updates', answered: b => { if (b === 'Page') ask(); } });
    ask(); for (const t of ['p1', 'p2', 'p3']) await a.say('problem', t); await shows(['Release', 'p1', 'p2']); await press('Release', 'Page'); await nap(300); await shows(['Release', 'p1', 'p2']); await press('Release', 'Later'); await shows(['p1', 'p2', 'p3']); await clear();
  },

  async 'a title that nobody sees is none'() {
    const check = require(at('plugins/_core/Notices/shape.js'));
    for (const title of ['\u200b', '\u200d\u2060', '\u3164', '\u2800', '\u00ad \ufeff', '\ufe0f']) { assert.throws(() => check({ type: 'note', title }), /title/); assert.throws(() => check({ type: 'question', title: 'x', buttons: [title] }), /button/); }
    for (const title of ['👨‍👩‍👧', '❤️', 'ä', 'שלום', '?']) check({ type: 'note', title });
  },

  async 'an empty list of buttons is the same in every language'() {
    put('plugins/EL/index.lua', 'venclave.notice({ type = "problem", title = "E Lua", buttons = {} })'); put('plugins/EP/index.py', 'import venclave\nvenclave.notice({"type": "problem", "title": "E Python", "buttons": []})');
    await on('EL'); await on('EP'); await shows(['E Lua', 'E Python']); await off('EL'); await off('EP'); await shows([]);
  },

  async 'bad JSON from WebAssembly gives -1'() {
    if (!blood) return console.log('  left out: no Blood compiler');
    put('plugins/BadJson/index.blood', 'namespace plugin\n\n@export("start") pub fn start() {\n    provide { venclave.Claude } {\n        let none: Vec<u8> = []\n        let n = venclave.Claude.ask(std.bytes.of_str("notice"), std.bytes.of_str("{bad"), std.bytes.of_str("1"), mut none)\n        venclave.log("gave ${n}")\n    }\n}\n');
    await on('BadJson'); await until('-1', () => logs().includes('BadJson: gave -1')); await off('BadJson');
  },

  async 'a page reload brings questions and problems back, answered once'() {
    const a = await speaker('Weather'); await a.say('question', 'Still?', { buttons: ['No', 'Yes'] }); await a.say('problem', 'Broken'); await shows(['Still?', 'Broken']);
    await reloaded(); await shows(['Still?', 'Broken']); await press('Still?', 'Yes'); await shows(['Broken']); await reloaded(); await shows(['Broken']); assert.deepEqual(a.heard, ['Still?: Yes']); await clear();
  },

  async 'a question before Notices starts still gets its answer'() {
    const a = await speaker('Weather');
    await host()._end('Notices');
    await a.say('question', 'Early?', { buttons: ['Yes'] });
    await host().reload('Notices');
    await shows(['Early?']); await press('Early?', 'Yes'); await until('answered', () => a.heard.length);
    assert.deepEqual(a.heard, ['Early?: Yes']);
  },

  async 'a hot reload of the notices loses none and answers none'() {
    const a = await speaker('Weather'); await a.say('question', 'Still?', { buttons: ['No', 'Yes'] }); await shows(['Still?']);
    put('plugins/_core/Notices/page.js', fs.readFileSync(at('plugins/_core/Notices/page.js'), 'utf8') + '\n'); const n = logs().split('started Notices').length; await until('reloaded', () => logs().split('started Notices').length > n);
    await shows(['Still?']); await until('the old one is gone', () => page.ev(`document.querySelectorAll('${N}').length===1`)); await a.say('note', 'and on'); await shows(['Still?', 'and on']); await press('Still?', 'No'); await until('answered', () => a.heard.length); assert.deepEqual(a.heard, ['Still?: No']); await clear();
  },

  async 'when a plugin stops its own go, and it hears "closed" first'() {
    const a = await speaker('Weather'), b = await speaker('Music'); await a.say('question', 'Mine?', { buttons: ['A'] }); await a.say('note', 'mine'); await b.say('problem', 'theirs'); await shows(['Mine?', 'mine', 'theirs']);
    await off('Weather'); await shows(['theirs']); assert.deepEqual(a.heard, ['Mine?: closed']); await clear();
    put('plugins/Py/index.py', 'import venclave as v\nv.notice({"type": "question", "title": "Py?", "buttons": ["A"]}, lambda b: v.log("py heard " + b))\n@v.on("stop")\ndef bye(): v.log("py stops")'); await on('Py'); await shows(['Py?']); await off('Py'); await shows([]); assert.match(logs(), /py heard closed[\s\S]*py stops/);
    put('plugins/Dies/index.py', 'import venclave as v, os\nv.notice({"type": "question", "title": "Dies?", "buttons": ["A"]}, print)\n@v.every(0.5)\ndef f(): os._exit(3)'); await on('Dies'); await shows(['Dies?']); await shows([]); await off('Dies');
  },

  async 'the same in Python, Lua and TypeScript'() {
    put('plugins/P/index.py', 'import venclave as v\nv.notice({"type": "question", "title": "Python?", "text": "é 🩸", "buttons": ["No", "Yes"]}, lambda b: v.log("P said " + b))\ntry: v.notice({"type": "note"})\nexcept Exception as e: v.log("refused: " + str(e))');
    put('plugins/L/index.lua', 'venclave.notice({ type = "question", title = "Lua?", buttons = { "No", "Yes" } }, function(b) print("L said " .. b) end)\nvenclave.notice({ type = "note", title = "Lua note" })\nprint(pcall(venclave.notice, { type = "note", title = "x", colour = "red" }))');
    put('plugins/T/index.ts', "module.exports = { async start({ venclave }: any): Promise<void> { await venclave.notice({ type: 'problem', title: 'TypeScript', buttons: ['Open'] }, (b: string) => venclave.log('T said ' + b)); } };");
    await on('P'); await on('L'); await on('T'); await shows(['Python?', 'Lua?', 'TypeScript']); assert.match(logs(), /P: refused: notice: title must be text/); assert.match(logs(), /L: false/);
    await press('Python?', 'Yes'); await press('Lua?', 'No'); await press('TypeScript', 'Open'); for (const t of ['P said Yes', 'L said No', 'T said Open']) await until(t, () => logs().includes(t)); await shows(['Lua note']); for (const p of 'PLT') await off(p); await shows([]);
  },

  async 'the example in Blood shows all three'() {
    if (!blood) return console.log('  left out: no Blood compiler');
    await on('HelloNotices'); await shows(['Good to see you', 'Time for tea?']); await press('Time for tea?', 'Make tea'); await shows(['Good to see you', 'The kettle is empty']); await press('The kettle is empty', 'Fill it');
    await until('both answers', () => /answer 1: Make tea[\s\S]*answer 2: Fill it/.test(logs())); await off('HelloNotices'); await shows([]);
  },

  async 'in the window that is in front, and answered in one'() {
    const second = await open('light'), a = await speaker('Weather');
    try {
      windows[0].emit('focus'); await a.say('question', 'Here?', { buttons: ['A'] }); await shows(['Here?']); assert.deepEqual(await titles(second), []);
      windows[1].emit('focus'); await shows(['Here?'], second); await shows([]);
      windows[0].emit('focus'); await shows(['Here?']); await shows([], second);
      // A small window of Claude's in front doesn't take it.
      await second.send('Emulation.setDeviceMetricsOverride', { width: 480, height: 300, deviceScaleFactor: 1, mobile: false }); windows[1].emit('focus'); await nap(300); await shows(['Here?']);
      // The one it is in closes.
      await second.send('Emulation.clearDeviceMetricsOverride'); windows[1].emit('focus'); await shows(['Here?'], second); const w = windows.pop(); w.isDestroyed = () => true; w.emit('destroyed'); await shows(['Here?']);
      await press('Here?', 'A'); await until('answered', () => a.heard.length); assert.equal(a.heard.length, 1);
    } finally { if (windows.length > 1) windows.pop(); await second.close(); }
  },

  async 'the panel, a small window, and time that stands still there'() {
    const a = await speaker('Weather'), seen = () => page.ev(`document.querySelector('${N} .n-card').checkVisibility()`);
    await until('the panel is there', () => page.ev('!!window.__ClaudePluginsV2')); await a.say('note', 'waits'); await shows(['waits']); await page.ev('__ClaudePluginsV2.open()'); assert.equal(await seen(), false); await nap(5000); await page.key('Escape', 27); assert.equal(await seen(), true); await shows([]);
    await page.ev('__ClaudePluginsV2.open()'); await a.say('problem', 'under it'); await shows(['under it']); assert.equal(await seen(), false); await page.key('Escape', 27); assert.equal(await seen(), true);
    const size = (width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await size(480, 700); assert.equal(await seen(), false); await size(510, 420); assert.equal(await seen(), true);
    const text = 'A long line of words. '.repeat(18); for (const t of ['l1', 'l2']) await a.say('problem', t, { text }); await shows(['under it', 'l1', 'l2']); await nap(200);
    assert.deepEqual(await page.ev(`(b=>[b.scrollHeight>b.clientHeight,b.scrollWidth<=b.clientWidth,b.getBoundingClientRect().left>=0])(document.querySelector('${N}'))`), [true, true, true]); await page.over(card('l2')); assert.equal(await page.ev(`document.querySelector('${card('l2')}').matches(':hover')`), true, 'all can be reached');
    await page.send('Emulation.clearDeviceMetricsOverride'); await clear();
  },

  async 'the theme\'s colours, and no motion for those who turned it off'() {
    const a = await speaker('Weather'), back = () => page.ev(`getComputedStyle(document.querySelector('${N} .n-card')).backgroundColor`);
    await a.say('problem', 'one'); await shows(['one']); assert.equal(await back(), 'rgb(48, 48, 48)'); await page.ev(`document.documentElement.style.setProperty('--cds-surface-popover','#102030');0`); assert.equal(await back(), 'rgb(16, 32, 48)'); await page.ev(`document.documentElement.removeAttribute('style');0`); await clear();
    const moves = async () => { await page.ev(`window.moved=0;Element.prototype.real=Element.prototype.real||Element.prototype.animate;Element.prototype.animate=function(){moved++;return this.real.apply(this,arguments)};0`); await a.say('question', 'q', { buttons: ['A'] }); await a.say('note', 'n'); await shows(['q', 'n']); await press('q', 'A'); await shows(['n']); await clear(); return page.ev('moved'); };
    assert(await moves() >= 4); await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); assert.equal(await moves(), 0); await page.send('Emulation.setEmulatedMedia', { features: [] });
  },

  async 'pictures'() {
    if (!shots) return;
    for (const mode of ['dark', 'light']) {
      const p = page; windows.length = 0; page = await open(mode); windows[0].emit('focus');
      try {
        const a = await speaker('Weather'), clip = async t => { await page.nap(1700); const r = await page.ev(`(r=>({x:r.x-24,y:r.y-24,width:r.width+40,height:r.height+48}))(document.querySelector('${card(t)}').getBoundingClientRect())`); return { ...r, scale: 2 }; };
        const three = [['note', 'Rain from four on', { text: 'It stops again at about six.' }], ['question', 'Move the walk to Sunday?', { text: 'Saturday afternoon will be wet, Sunday stays dry until the evening.', buttons: ['Keep it', 'Move it'] }], ['problem', 'The forecast is two days old', { text: 'The weather service hasn\'t answered since Thursday.', buttons: ['Try again'] }]];
        for (const [type, title, more] of three) { await a.say(type, title, more); await shows([title]); await page.shot(`${type}-${mode}`, await clip(title)); await clear(); }
        await a.say(...three[0]); await a.say(...three[0]); for (const t of three) await a.say(...t); await shows(three.map(t => t[1])); await page.nap(1500); await page.shot('three-' + mode); await clear();
        queue().show({ type: 'question', title: 'Venclave 0.3.0 is out', text: 'Do you want to update? Your settings and own files stay.', buttons: ['Later', 'Update'] }); queue().show({ type: 'problem', title: 'The update is not finished', text: 'A file is in use.\nThe next start of Claude finishes it or takes it back.', buttons: ['OK'] }); queue().show({ type: 'note', title: 'Updating Venclave', text: 'You can go on working.' }, { stays: true, mood: 'work' });
        await shows(['Venclave 0.3.0 is out', 'The update is not finished', 'Updating Venclave']); await page.nap(2000); await page.shot('venclave-' + mode); assert.deepEqual(await page.ev('errors'), []); await clear();
      } finally { await page.close(); page = p; }
    }
  },
};

(async () => {
  try {
    page = await open();
    await new Function('require', '__venclaveRoot', fs.readFileSync(at('tools/plugin-host.js'), 'utf8'))(require, ROOT);
    // Providers starts anew when a voice changes, or the file that finds them.
    fs.mkdirSync(at('plugins/_core/_voices'), { recursive: true });
    const seen = () => host()._signature('Providers', at('plugins/Providers/index.js')); let before = seen();
    for (const f of ['voices.js', '_voices/new.js']) { fs.writeFileSync(at('plugins/_core/' + f), '// changed'); assert.notEqual(seen(), before, f); before = seen(); }
    for (const [name, test] of Object.entries(tests)) if (!process.env.ONLY || name.includes(process.env.ONLY)) { await test(); assert.deepEqual(await page.ev('errors'), []); console.log('ok  ' + name); }
  } catch (e) { console.error(e); try { console.error(logs().split('\n').slice(-12).join('\n')); } catch (e2) {} process.exitCode = 1; }
  if (globalThis.__claudePlugins) for (const name of [...host().entries.keys()]) await host()._alone(name, () => host()._end(name));
  await page.close();
  try { fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 5 }); } catch (e) {}
  process.exit();
})();
