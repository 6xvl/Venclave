// The model menu's line about what a switch reads: its rules, the size from a transcript, and the menu in Edge with two chats.
//   node switchlinetest.js      SHOTS=<folder> also makes pictures
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { EventEmitter } = require('node:events'), { Worker } = require('node:worker_threads');
const { switchLine } = require('../plugins/Providers/switchline');
const { chatSize } = require('../plugins/Providers/chatsize');
const { claudeRooms } = require('../plugins/Providers/rooms');
const edge = require('./edge');
const plugin = path.join(__dirname, '../plugins/Providers');
const NOW = Date.parse('2026-12-28T12:00:00Z'), MIN = 60000;

function rules() {
  const claude = { id: 'claude-a', room: 1e6, claude: true }, other = { id: 'gpt', room: 129000 };
  const chat = (size, more) => ({ size, answered: {}, shown: null, ...more }), answered = (id, ago) => chat(427000, { answered: { [id]: NOW - ago } });
  const big = 'Too big for it: Claude would sum up this chat', cached = 'Reads about 427k tokens, part of it may be cached';
  for (const [name, c, to, text] of [
    ['fits', chat(427000), claude, 'Reads about 427k tokens'],
    ['answered lately', answered('claude-a', 59 * MIN), claude, cached],
    ['an hour ago', answered('claude-a', 60 * MIN), claude, 'Reads about 427k tokens'],
    ['another one answered', answered('claude-b', MIN), claude, 'Reads about 427k tokens'],
    ['the same with its marks', answered('claude-a-20251101', MIN), { ...claude, id: 'claude-a[1m]' }, cached],
    ['no cache for others', answered('gpt', MIN), { ...other, room: 1e6 }, 'Reads about 427k tokens'],
    ['other, too small', chat(427000), other, 'Reads up to 110k of 427k tokens, the rest stays findable'],
    ['other, just below 85%', chat(84999), { ...other, room: 1e5 }, 'Reads about 85k tokens'],
    ['other, at 85%', chat(85000), { ...other, room: 1e5 }, 'Reads up to 85k of 85k tokens, the rest stays findable'],
    ['Claude, full', chat(200000), { ...claude, room: 200000 }, 'Reads about 200k tokens'],
    ['Claude, one over', chat(200001), { ...claude, room: 200000 }, big],
    ['too big wins over cached', answered('claude-a', MIN), { ...claude, room: 200000 }, big],
    ['in use', chat(427000), { ...claude, inUse: true }, null],
    ['999k', chat(999499), claude, 'Reads about 999k tokens'], ['1.0M', chat(999500), claude, 'Reads about 1.0M tokens'],
    ['new chat', null, claude, null], ['no size', chat(0), claude, null], ['size missing', {}, claude, null],
    ['no room', chat(5), { ...claude, room: 0 }, null], ['room missing', chat(5), { id: 'x' }, null], ['room not a number', chat(5), { ...claude, room: NaN }, null], ['no model', chat(5), undefined, null],
    ['after a small model, surely whole', chat(33000, { shown: 100000 }), claude, 'Reads about 33k tokens'],
    ['after a small model, maybe shortened', chat(50000, { shown: 100000 }), claude, null],
    ['after a model with unknown room', chat(5000, { shown: 0 }), claude, null],
  ]) {
    const line = switchLine(c, to, NOW);
    assert.equal(line && line.text, text, name);
    if (line) assert.equal(line.warn, text === big, name);
  }
}

// The app's temporary engines on a stand-in. `says[model]` is what one answers, or a function.
const nap = ms => new Promise(r => setTimeout(r, ms));
function engines(says, took = 5) {
  const app = { asked: [], running: 0, most: 0, counts: 0, how: { countsLocally: true }, async withTemporaryQuery(cwd, does, a, b, { withoutFolderSettings, model }) {
    assert.equal(cwd, os.homedir()); assert.equal(withoutFolderSettings, true);
    app.asked.push(model); app.most = Math.max(app.most, ++app.running);
    try {
      await nap(took);
      return await does({ getContextUsage: async ({ detail }) => { assert.equal(detail, 'summary'); app.counts++; await nap(took); return typeof says[model] === 'function' ? says[model]() : says[model]; } }, app.how);
    } finally { await nap(took); app.running--; }
  } };
  return app;
}
const full = { rawMaxTokens: 200000, autoCompactThreshold: 167000 };

async function rooms() {
  const told = [], tell = (...all) => told.push(all), wait = async (app, n) => { for (let i = 0; i < 100 && (app.asked.length < n || app.running); i++) await nap(10); await nap(20); };
  let app = engines({ a: full, b: { rawMaxTokens: 500000 }, c: { rawMaxTokens: 500000, autoCompactThreshold: null }, d: full }), all = claudeRooms(app, tell, {});
  assert.equal(app.asked.length, 0, 'nothing before a menu opens');
  all.want(['a']); await nap(1); all.want(['a', 'b', 'c', 'd']); all.want(['d']);
  await wait(app, 4);
  assert.deepEqual(app.asked, ['a', 'd', 'b', 'c'], 'the marked one first, and each once'); assert.equal(app.most, 1);
  assert.deepEqual(told, [['a', 167000], ['d', 167000], ['b', 500000], ['c', 500000]], 'without a threshold all of the room');
  all.want(['b', 'a']); await nap(30); assert.equal(app.asked.length, 4); assert.deepEqual(told.slice(4), [['b', 500000], ['a', 167000]], 'remembered');
  // No number: not asked again for a while, and the others go on.
  told.length = 0;
  app = engines({ none: null, bad: () => { throw new Error('x'); }, hangs: () => new Promise(() => {}), zero: { rawMaxTokens: 0 }, a: full }); all = claudeRooms(app, tell, {}, 60, 400);
  all.want(['none', 'bad', 'hangs', 'zero', 'a']); await wait(app, 5);
  assert.deepEqual(told, [['a', 167000]]); assert.equal(app.running, 0); assert.equal(app.most, 1);
  all.want(['none', 'bad', 'hangs', 'zero']); await nap(20); assert.equal(app.asked.length, 5);
  await nap(400); all.want(['none']); await wait(app, 6); assert.equal(app.asked.length, 6, 'and later again');
  // An engine that would have to ask the network is not asked, and an app without this has no numbers.
  told.length = 0; app = engines({ a: full }); app.how = {}; claudeRooms(app, tell, {}).want(['a']); await wait(app, 1); assert.equal(app.counts, 0);
  claudeRooms({}, tell, {}).want(['a']); await nap(20); assert.deepEqual(told, []);
  // Stopped while one runs: it ends, nobody hears of it, and a new start waits for that.
  const kept = {}; app = engines({ hangs: () => new Promise(() => {}), a: full }, 30); all = claudeRooms(app, tell, kept);
  all.want(['hangs', 'a']); await nap(45); all.stop(); claudeRooms(app, tell, kept).want(['a']); await wait(app, 2);
  assert.deepEqual(app.asked, ['hangs', 'a']); assert.equal(app.most, 1); assert.equal(app.running, 0); assert.deepEqual(told, [['a', 167000]]);
  // One that never gets up: its model has no line, the others wait, also those of a new start, and go on when a menu opens later.
  const stuck = again => { told.length = 0; const app = engines({ slow: full, a: full, b: full }), real = app.withTemporaryQuery, free = []; app.withTemporaryQuery = async (...all) => { if (all[4].model !== 'slow') return real(...all); app.asked.push('slow'); await new Promise(r => free.push(r)); return real(...all); }; return { app, free, kept: {}, start(kept) { return claudeRooms(app, tell, kept, 50, again); } }; };
  let s = stuck(300), first = s.start(s.kept); first.want(['slow', 'a']); await nap(150); assert.deepEqual(s.app.asked, ['slow']);
  first.stop(); let second = s.start(s.kept); second.want(['a']); await nap(100); assert.deepEqual(s.app.asked, ['slow'], 'a new start waits too');
  await nap(250); assert.deepEqual(s.app.asked, ['slow'], 'not by itself, without a menu');
  second.want(['a']); await nap(60); assert.deepEqual(told, [['a', 167000]], 'the others go on');
  const counts = s.app.counts; s.free[0](); await nap(50); assert.equal(s.app.counts, counts, 'too late, it asks nothing'); assert.equal(told.length, 1);
  // Closed earlier: the others go on at once, by themselves.
  s = stuck(60000); s.start(s.kept).want(['slow', 'a', 'b']); await nap(100); assert.deepEqual(s.app.asked, ['slow']);
  s.free[0](); await nap(120); assert.deepEqual(told, [['a', 167000], ['b', 167000]]); assert.equal(s.app.counts, 2);
  // Stopped before the engine is up: it isn't even asked.
  app = engines({ a: full }, 30); all = claudeRooms(app, tell, {}); all.want(['a']); await nap(10); all.stop(); await wait(app, 1); assert.equal(app.counts, 0); assert.equal(told.length, 2);
}

const said = (model, ago, sizes, more = {}) => ({ type: 'assistant', timestamp: new Date(NOW - ago * MIN).toISOString(), ...more,
  message: { id: more.id || 'msg_1', model, content: [], usage: { input_tokens: sizes[0], cache_read_input_tokens: sizes[1], cache_creation_input_tokens: sizes[2], output_tokens: 9 } } });

async function sizes(home) {
  const id = '00000000-0000-0000-0000-000000000001', folder = path.join(home, 'project'), file = path.join(folder, id + '.jsonl');
  fs.mkdirSync(folder);
  const read = (...rows) => { fs.writeFileSync(file, rows.map(r => JSON.stringify(r) + '\n').join('')); return chatSize(file, NOW); };
  const main = said('claude-a', 5, [2, 400000, 27000]), found = { size: 427002, model: 'claude-a', provider: null, answered: { 'claude-a': NOW - 5 * MIN } };
  assert.deepEqual(read(said('claude-b', 70, [1, 1, 1]), main, { type: 'user', message: { content: 'x' } }), found);
  assert.deepEqual(read(main, said('claude-b', 1, [9, 9, 9], { isSidechain: true })), found, 'a helper does not count');
  assert.deepEqual(read(main, said('<synthetic>', 1, [0, 0, 0]), said('claude-b', 1, [0, 0, 0])), found);
  assert.deepEqual(read(main, said('claude-a', 1, [1000, 0, 0], { isApiErrorMessage: true }), said('<synthetic>', 1, [1000, 0, 0])), found, 'an error has no size');
  assert.deepEqual(read(said('claude-b', 9, [1, 1, 1]), main).answered, { 'claude-a': NOW - 5 * MIN, 'claude-b': NOW - 9 * MIN });
  assert.equal(read(main, { type: 'system', subtype: 'compact_boundary' }, { type: 'user', isCompactSummary: true, message: { content: 'x' } }), null, 'summed up, no answer yet');
  assert.equal(read(main, { type: 'user', isCompactSummary: true }, said('claude-a', 1, [2, 30000, 0])).size, 30002);
  assert.equal(read(said('gpt', 1, [5, 5, 5], { id: 'msg_ven_codex_1' })).provider, 'codex');
  assert.equal(read(), null);
  read(main); fs.appendFileSync(file, '{"type":"assi'); assert.deepEqual(chatSize(file, NOW), found, 'a line still being written');
  // 100 MB before it and a line longer than a block after it.
  const fd = fs.openSync(file, 'w'), filler = (JSON.stringify({ type: 'user', data: 'x'.repeat(65000) }) + '\n').repeat(64);
  for (let i = 0; i < 25; i++) fs.writeSync(fd, filler);
  fs.writeSync(fd, JSON.stringify(main) + '\n' + JSON.stringify({ type: 'user', data: 'é'.repeat(1.5e6) }) + '\n'); fs.closeSync(fd);
  const start = performance.now();
  assert.deepEqual(chatSize(file, NOW), found);
  console.log(`${(fs.statSync(file).size / 1e6).toFixed(0)} MB transcript: ${(performance.now() - start).toFixed(0)} ms, in the thread`);
  const ask = id => new Promise((done, fail) => new Worker(path.join(plugin, 'chatsize.js'), { workerData: { chatSize: id, root: home } }).once('message', done).once('error', fail));
  assert.equal((await ask(id)).size, 427002);
  const config = path.join(home, 'custom');
  fs.mkdirSync(path.join(config, 'projects', 'project'), { recursive: true });
  fs.writeFileSync(path.join(config, 'projects', 'project', id + '.jsonl'), JSON.stringify(main));
  const worker = new Worker(path.join(plugin, 'chatsize.js'), { workerData: { chatSize: id }, env: { CLAUDE_CONFIG_DIR: config, USERPROFILE: home } });
  assert.equal((await require('node:events').once(worker, 'message'))[0].size, 427002);
  assert.equal(await ask('../x'), null);
}

// Claude's menu as far as menu.js looks at it, and a client with the list of models.
const HTML = `<!doctype html><style>
  body{margin:0;font:14px/20px system-ui;background:var(--back);color:var(--text)}
  .light{--back:#faf9f5;--pop:#fff;--text:#29261b;--cds-fill-accent:#c6613f}.dark{--back:#262624;--pop:#30302e;--text:#f5f4ed;--cds-fill-accent:#d97757}
  .panes{display:flex}.panes>div{flex:1;height:520px;padding:12px;border:1px solid #8884}button{font:inherit;color:inherit;background:none;border:0}
  .pop{position:absolute;box-sizing:border-box;background:var(--pop);border:1px solid #8884;border-radius:12px;padding:5px;box-shadow:0 4px 20px #0003}
  #menu{top:50px;width:240px}.row{display:flex;padding:6px 8px;border-radius:8px}.row[data-highlighted]{background:#8882}[role=separator]{height:1px;margin:5px 8px;background:#8884}
  .min-w-0{min-width:0}.flex-1{flex:1}
</style><body class="light"><div class="panes">${['local_a', 'local_b', 'new'].map(id => `<div data-session-id="${id}"><button id="${id}" data-cds="ModelSelector" aria-expanded="false">Opus 5.6</button></div>`).join('')}</div><div id="root"></div><script>
  const model = (id, name, section, more) => ({ id, name, section, ...more });
  let data = { model_selector_config: [{ id: 'ccd', models: [model('claude-opus-5-6', 'Opus 5.6', 'main'), model('claude-small', 'Haiku 5.5', 'main'),
    model('claude-silent', 'Sonnet 5', 'main'), model('claude-wide[1m]', 'Sonnet 4.6', 'overflow')] }] };
  const query = { queryKey: ['current_account'], state: { data, dataUpdatedAt: 1 } };
  const client = { getQueryCache: () => ({ getAll: () => [query], subscribe: () => () => {} }), setQueryData: (k, d) => { query.state.data = d; } };
  document.getElementById('root').__reactContainer$x = { memoizedProps: { client } };
  const shown = () => query.state.data.model_selector_config[0].models;
  const light = e => { document.querySelectorAll('#menu .row').forEach(r => r.toggleAttribute('data-highlighted', r === e)); };
  function closeMenu() { document.querySelectorAll('.pop').forEach(e => e.parentElement.remove()); document.querySelectorAll('button').forEach(b => b.setAttribute('aria-expanded', 'false')); }
  function openMenu(id) {
    closeMenu();
    const button = document.getElementById(id), box = document.createElement('div');
    box.innerHTML = '<div id="menu" class="pop" role="menu" data-cds="ModelSelector" data-open><div class="cds-menu-scroller">' + shown().filter(m => m.section === 'main').map(m => '<div class="row" role="menuitemradio" data-model-id="' + m.id + '">' + m.name + '</div>').join('')
      + '<div role="separator"></div><div class="row" role="menuitem" aria-haspopup="menu" aria-expanded="false">Effort</div><div class="row" id="more" tabindex="0" role="menuitem" aria-haspopup="menu" aria-expanded="false" aria-controls="sub">More models</div></div></div>';
    document.body.append(box);
    document.getElementById('menu').style.left = button.getBoundingClientRect().left + 'px';
    box.querySelectorAll('.row').forEach(r => r.addEventListener('pointerenter', () => light(r)));
    const more = document.getElementById('more');
    more.addEventListener('click', () => {
      const sub = document.createElement('div');
      sub.innerHTML = '<div id="sub" class="pop" style="left:0;top:0" role="menu"><div class="cds-menu-scroller"><div role="group"></div></div></div>';
      document.body.append(sub); light(more); more.setAttribute('aria-expanded', 'true');
    });
    button.setAttribute('aria-expanded', 'true');
    more.focus();
  }
  const reads = () => { const e = document.querySelector('[aria-description]'); return e ? e.ariaDescription : document.querySelector('[aria-expanded=true][data-cds=ModelSelector]')?.parentElement.dataset.sessionId === 'new' ? null : ''; };
</script>`;

async function menu() {
  const index = fs.readFileSync(path.join(plugin, 'index.js'), 'utf8'), start = index.indexOf('function pages(');
  const { windows, run, install } = require('../plugins/_core/Claude/App/pages');
  const pages = new Function('fs', 'path', 'windows', 'run', 'install', index.slice(start, index.indexOf('\nmodule.exports', start)) + '; return pages;')(fs, path, windows, run, install);
  const browser = await edge(HTML, { width: 1000, height: 560, shots: process.env.SHOTS }), { ev, over } = browser;
  const wc = Object.assign(new EventEmitter(), { isDestroyed: () => false, getURL: () => 'https://claude.ai/', executeJavaScript: code => ev(code) });
  const ago = Date.now() - MIN, asked = [], chats = { local_a: { size: 427000, shown: null, answered: { 'claude-wide': ago } }, local_b: { size: 90000, shown: null, answered: {} } };
  let models = [{ id: 'gpt-6-sol', name: 'GPT-6 Sol', provider: 'Codex', of: 'codex', room: 129000 }, { id: 'gpt-6-luna', name: 'GPT-6 Luna', provider: 'Codex', of: 'codex', room: 0 },
    { id: 'claude-opus-4-5-20251101', name: 'Opus 4.5', provider: 'Anthropic' }];
  const turn = { undo: [] }, ctx = { pluginDir: plugin, electron: { app: new EventEmitter(), webContents: { getAllWebContents: () => [wc] } } };
  let slow = 0;
  const app = engines({ 'claude-opus-5-6': full, 'claude-small': full, 'claude-opus-4-5-20251101': full, 'claude-wide[1m]': { rawMaxTokens: 500000, autoCompactThreshold: 467000 } }, 60);
  const numbers = claudeRooms(app, (...all) => made.room(...all), {}); turn.undo.push(numbers.stop);
  const made = pages(ctx, turn, () => JSON.stringify([models, [{ name: 'Codex' }], [], [], [], []]), null, async id => { asked.push(id); await nap(slow); return chats[id] || null; }, numbers.want);
  const until = async (what, code) => { for (let i = 0; i < 60; i++) { if (await ev(code)) return; await nap(50); } throw new Error('never: ' + what + ', it says ' + await ev('reads()')); };
  const line = async text => { await until(text, `reads()===${JSON.stringify(text)}`); heights.add(await ev(`document.getElementById('menu').offsetHeight`)); };
  const heights = new Set(), row = id => `#menu [data-model-id="${id}"]`, chip = name => `.ven-chip[aria-label="${name}"]`;
  const open = async id => { await ev(`openMenu('${id}')`); await until('the menu', `!!document.querySelector('.ven-models')`); };
  // The menu and its panel alone, twice as large.
  const picture = async name => {
    await ev(`document.querySelector('.panes').style.visibility='hidden'`); await nap(300);
    const clip = await ev(`(()=>{const r=[...document.querySelectorAll('.pop')].map(e=>e.getBoundingClientRect()),x=Math.min(...r.map(b=>b.left))-12,y=Math.min(...r.map(b=>b.top))-12;return {x,y,width:Math.max(...r.map(b=>b.right))+12-x,height:Math.max(...r.map(b=>b.bottom))+12-y,scale:2}})()`);
    for (const theme of ['light', 'dark']) { await ev(`document.body.className='${theme}'`); await browser.shot(name + '-' + theme, clip); }
    await ev(`document.querySelector('.panes').style.visibility=''`);
  };
  const big = 'Too big for it: Claude would sum up this chat', part = 'Reads up to 110k of 427k tokens, the rest stays findable';
  try {
    await until('the page', '!!window.__VenclaveProviders && shown().some(m => m.venProvider)');
    assert.equal(app.asked.length, 0, 'no engine before a menu opens');
    await open('local_a');
    await line('');
    await over(row('claude-small')); await line(big);   // comes while the mouse stays there
    assert.equal(await ev(`document.querySelector('.ven-reads').hasAttribute('data-warn')`), true);
    await over(row('claude-opus-5-6')); await line('');
    await over(row('claude-silent')); await line('');
    await over('[data-provider="Codex"]'); await until('the panel', `!!document.querySelector('${chip('GPT-6 Sol')}')`); await line('');
    await over(chip('GPT-6 Sol')); await line(part);
    assert.equal(await ev(`document.querySelector('.ven-reads').hasAttribute('data-warn')`), false);
    await picture('line');
    assert.equal(await ev(`(()=>{const e=document.querySelector('.ven-reads');return e.scrollHeight<=e.clientHeight&&e.offsetWidth<=e.parentElement.clientWidth})()`), true, 'the longest text has room');
    await over(chip('GPT-6 Luna')); await line('');
    // With the keys: into the panel, from chip to chip and out again.
    await ev('closeMenu()'); await open('local_a');
    await browser.key('ArrowDown', 40); await browser.key('ArrowRight', 39); await line('');   // the one in use
    await browser.key('ArrowDown', 40); await line(big);
    await browser.key('ArrowDown', 40); await browser.key('ArrowRight', 39);
    await line('Reads about 427k tokens, part of it may be cached');
    await ev('closeMenu()'); await open('local_a');
    await browser.key('ArrowDown', 40); await browser.key('ArrowDown', 40); await browser.key('ArrowRight', 39); await line(part);
    await browser.key('ArrowLeft', 37); await line('');
    assert.equal(heights.size, 1, 'the menu keeps its height: ' + [...heights]);
    // The other pane has the smaller chat. An answer for the first one that comes late doesn't count.
    slow = 300; await open('local_a'); await nap(50); await open('local_b'); await over(row('claude-small')); await line('Reads about 90k tokens'); await nap(400);
    assert.equal(await ev('reads()'), 'Reads about 90k tokens'); slow = 0;
    assert.deepEqual(asked.slice(-2), ['local_a', 'local_b']);
    // The pane shows another chat while its menu is open: first nothing, then that one's, also when the old answer comes late.
    const show = id => ev(`document.getElementById('local_a').parentElement.setAttribute('data-session-id','${id}')`);
    await open('local_a'); await over(row('claude-small')); await line(big);
    slow = 200; await show('local_b'); await nap(60); assert.equal(await ev('reads()'), ''); await line('Reads about 90k tokens');
    await show('local_a'); await nap(60); await show('local_b'); await line('Reads about 90k tokens'); await nap(300); assert.equal(await ev('reads()'), 'Reads about 90k tokens');
    slow = 0; await show('new'); await until('no line in a new chat', 'reads()===null'); await show('local_a'); await line(big);
    // The same for a menu that was opened on a new chat.
    await show('new'); await open('local_a'); await over(row('claude-small')); assert.equal(await ev('reads()'), null);
    await show('local_a'); await line(big); await show('new'); await until('the line is gone', 'reads()===null'); await show('local_a');
    await open('new'); assert.equal(await ev('reads()'), null);
    // Closed, but still in the page for its way out: another chat isn't read any more.
    await open('local_a'); await over(row('claude-small')); await line(big); const read = asked.length;
    await ev(`document.getElementById('local_a').setAttribute('aria-expanded','false')`); await show('local_b'); await nap(100);
    assert.equal(asked.length, read, 'a closed menu reads nothing');
    // Opened again before it was gone: it shows the pane's chat of now, and goes on following it.
    await ev(`document.getElementById('local_a').setAttribute('aria-expanded','true')`); await line('Reads about 90k tokens');
    await show('new'); await until('no old warning', 'reads()===null'); await show('local_a'); await line(big);
    // An answer that comes after closing, or after the menu is gone and another one is open, reads nothing either.
    for (const gone of [false, true]) {
      slow = 200; await open('local_a'); await nap(50); const before = asked.length;
      await ev(gone ? 'closeMenu()' : `document.getElementById('local_a').setAttribute('aria-expanded','false')`); await show('local_b');
      if (gone) await ev(`document.getElementById('local_a').setAttribute('aria-expanded','true')`);
      await nap(400); assert.equal(asked.length, before, 'a late answer reads nothing, gone: ' + gone); await ev('closeMenu()'); await show('local_a'); slow = 0;
    }
    // One that Claude's own menu leaves out.
    await open('local_a'); await ev(`document.getElementById('more').focus()`); await over('[data-provider="Anthropic"]'); await until('Opus 4.5', `!!document.querySelector('${chip('Opus 4.5')}')`);
    await over(chip('Opus 4.5')); await line(big); await picture('warning');
    assert.equal(heights.size, 1); assert.equal(app.most, 1); assert.equal(new Set(app.asked).size, app.asked.length, 'each model once: ' + app.asked);
    // A new script takes over, and in the end nothing is left.
    models = models.slice(0, 1); made.refresh(); await ev('closeMenu()'); await until('the new script', '!!window.__VenclaveProviders'); await nap(200);
    await open('local_a'); await over(row('claude-small')); await line(big);
    turn.undo.forEach(f => f()); await until('it is gone', '!window.__VenclaveProviders');
    assert.equal(await ev(`document.querySelectorAll('.ven-reads,.ven-list,.ven-models').length`), 0);
    const n = asked.length; await ev(`closeMenu();openMenu('local_b')`); await nap(200); assert.equal(asked.length, n);
  } finally { await browser.close(); }
}

(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'switchline-'));
  try { rules(); await rooms(); await sizes(home); await menu(); console.log('switchlinetest passed'); }
  finally { fs.rmSync(home, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
