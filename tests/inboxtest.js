// The Inbox plugin in a page whose sidebar holds its chats the way Claude's does.
//   node inboxtest.js [folder with Claude's own .css files] [folder for pictures]
const fs = require('fs'), path = require('path'), assert = require('assert');
const edge = require('./edge');
const [, , cssDir, shots] = process.argv;
const DIR = path.join(__dirname, '../plugins/Inbox');
const { stack, register, currentModel } = require('../plugins/_core/chat-models');
const rules = require(DIR + '/rules.js');

// ---- The rules alone
const HOUR = 3600000, DAY = 24 * HOUR, T = 1000 * DAY;
const chat = more => ({ id: 'a', at: T, starred: false, asks: false, works: false, failed: false, unread: false, ...more });
const after = (c, mine, now) => rules.shelf(c, rules.live(c, mine, now), now);
const settled = rules.put(chat(), {}, 'settle', T), asking = chat({ asks: true });
assert.equal(after(chat(), settled, T + HOUR), 'Settled');
assert.equal(after(chat({ works: true }), settled, T + HOUR), 'Working', 'written to again');
assert.equal(after(chat({ unread: true, at: T + 5 }), settled, T + HOUR), 'Inbox', 'something new');
assert.equal(after(chat({ unread: true, at: T - 5 }), settled, T + HOUR), 'Settled', 'it was unread already');
assert.equal(rules.put(chat({ works: true }), {}, 'settle', T).settled, undefined, 'what still works is not done');
assert.equal(after(asking, rules.put(asking, {}, 'settle', T), T + 1), 'Settled', 'put away with its question');
const snoozed = rules.put(chat(), {}, 'snooze', T, T + HOUR);
assert.equal(after(chat({ works: true, starred: true }), {}, T + 1), 'Working');
assert.equal(after(chat({ works: true }), snoozed, T + 1), 'Working');
assert.equal(after(chat({ unread: true, at: T + 5 }), snoozed, T + 9), 'Snoozed', 'an answer waits');
assert.equal(after(chat({ unread: true, failed: true, at: T + 5 }), snoozed, T + 9), 'Needs you', 'a failure does not');
assert.equal(after(asking, snoozed, T + 9), 'Needs you');
assert.equal(after(chat({ asks: true, starred: true }), {}, T), 'Needs you', 'also when it is pinned');
assert.equal(after(chat(), snoozed, T + HOUR), 'Inbox');
let quiet = rules.put(asking, {}, 'snooze', T, T + HOUR);
assert.equal(after(asking, quiet, T + 9), 'Snoozed', 'it asked before');
quiet = rules.live(chat(), quiet, T + 9);
assert.equal(after(asking, quiet, T + 10), 'Needs you', 'a new question');
assert.equal(rules.put(chat(), {}, 'snooze', T, T - 1).snoozed, undefined);
assert.equal(after(chat(), {}, T + 8 * DAY), 'Settled', 'nobody touched it for a week');
assert.equal(after(chat({ starred: true }), {}, T + 8 * DAY), 'Pinned');
assert.equal(after(chat(), rules.put(chat(), {}, 'return', T + 8 * DAY), T + 9 * DAY), 'Inbox');
// Like T3: at work by when it was sent, and what only writes on doesn't move.
const order = (shelf, all, mine = {}) => rules.sort(shelf, all, id => mine[id] || {}).map(c => c.id).join('');
assert.equal(order('Working', [chat({ id: 'l', at: T + 900, began: T }), chat({ id: 'f', at: T + 60, began: T + 50 })]), 'fl');
assert.equal(order('Inbox', [chat({ id: 'x' }), chat({ id: 'y', at: T - 9 })], { y: { back: T + 1 } }), 'yx');
assert.equal(order('Inbox', [chat({ id: 'r' }), chat({ id: 'n', at: T - 9, unread: true })]), 'nr', 'what is new comes before what was read');
assert.equal(order('Needs you', [chat({ id: 'f', unread: true, failed: true }), chat({ id: 'q', at: T - 9, asks: true })]), 'qf', 'a question before a failure');
assert.equal(order('Settled', [chat({ id: 'x' }), chat({ id: 'y', at: T - 9 })], { y: { settled: T + 1 } }), 'yx');
assert.equal(order('Snoozed', [chat({ id: 'x' }), chat({ id: 'y' })], { x: { snoozed: T + 9 }, y: { snoozed: T + 1 } }), 'yx');
assert.equal(rules.live(chat(), { pinned: true, touched: T - 80 * DAY }, T).touched, T, 'what is still there is not forgotten');
// Old, but just opened or unpinned: it stays where it is. Reading one that is put away doesn't bring it back.
const old = T + 8 * DAY, read = rules.put(chat({ unread: true }), {}, 'open', old);
assert.equal(after(chat(), read, old + 1), 'Inbox');
assert.equal(after(chat(), rules.put(chat(), { pinned: true }, 'unpin', old), old + 1), 'Inbox');
assert.equal(after(chat(), rules.put(chat(), {}, 'open', old), old + 1), 'Settled');
const friday = rules.naps(new Date(2026, 11, 25, 22).getTime()), sunday = rules.naps(new Date(2026, 11, 27, 8).getTime());
assert.deepEqual([friday.length, friday[3][1], sunday.length], [4, new Date(2026, 11, 28, 9).getTime(), 3]);

// ---- In a page
const css = cssDir ? fs.readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => fs.readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const html = `<!doctype html><html class="cds-root" data-mode="dark"><meta charset=utf8><style>${css}</style>
<body style="margin:0;background:var(--cds-surface-1,#191919);color:var(--cds-text-primary,#eee);font-family:var(--cds-font-sans,system-ui)">
<aside class="dframe-sidebar" style="position:static;width:300px;height:100vh;overflow:auto;padding:8px;box-sizing:border-box;background:var(--cds-surface-0,#0b0b0b)"><div data-todays-list><div id=nav>New session</div><div id=recents><div data-recents-list id=native></div></div></div></aside>
<script>
  // Like React: an element points at one of two versions, and the top knows which one is shown.
  window.opened = [];
  window.show = chats => {
    const native = document.getElementById('native');
    native.innerHTML = chats.map(c => '<div data-row-key="code:' + c.ref.id + '">' + c.title + '</div>').join('');
    const old = window.now, top = { memoizedProps: null, stateNode: {} };
    const list = { memoizedProps: { sessions: chats, onOpen: (ref, x, e) => { opened.push(ref.kind + ' ' + ref.id + ' ' + !!e); history.replaceState(null, '', '#'); } }, return: top };
    const host = { memoizedProps: {}, return: list };
    top.child = list; list.child = host; top.stateNode.current = top;
    if (old) { [[top, old.top], [list, old.list], [host, old.host]].forEach(([a, b]) => { a.alternate = b; b.alternate = a; }); old.top.stateNode.current = top; }
    window.now = { top, list, host };
    window.press = window.press || [];
    // The element keeps pointing at the old version.
    for (const e of native.children) e.__reactFiber$x = (old || window.now).host;
  };
  // Claude's rows are dragged from a press on them, and listen in the document for the rest.
  document.addEventListener('pointerdown', e => { const r = e.target.closest('[data-row-key]'); if (r) { const b = r.getBoundingClientRect(); window.at = null; press.push('down ' + r.dataset.rowKey + ' ' + (e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top - 40 && e.clientY <= b.bottom + 40)); window.dragged = true; } });
  document.addEventListener('pointermove', e => { if (window.dragged) window.at = Math.round(e.clientX) + ',' + Math.round(e.clientY); });
  document.addEventListener('pointerup', e => { if (window.dragged) { press.push('up ' + Math.round(e.clientX) + ',' + Math.round(e.clientY)); window.dragged = false; } });
</script>`;

(async () => {
  if (shots) {
    const { scan } = require(DIR + '/history');
    const file = path.join(shots, 'fixture.jsonl');
    const assistant = (model, id) => JSON.stringify({ type: 'assistant', message: { model, id } }) + '\n';
    fs.writeFileSync(file, assistant('claude-opus', 'msg_fixture') + '{broken\n' + assistant('qwen3', 'msg_ven_ollama_fixture'));
    const before = await scan(file, 0, []);
    assert.deepEqual(before.models.map(m => m.key), ['qwen', 'claude']);
    fs.appendFileSync(file, assistant('gpt-5-codex', 'msg_ven_codex_fixture'));
    const after = await scan(file, before.offset, before.models);
    assert.deepEqual(after.models.map(m => m.key), ['codex', 'qwen', 'claude']);
  }
  const page = await edge(html, { width: 700, height: 820, shots });
  const { ev, nap, click, key, shot, over } = page;
  const made = [], saved = {}, sessions = new Map();
  let modelUpdates = 0, modelAssets = 0;
  const manager = { sessions };
  const unregister = register(manager, model => model === 'gpt-oss:20b' ? 'ollama' : null);
  assert.equal(currentModel(manager, 'gpt-oss:20b').key, 'ollama');
  assert.deepEqual(stack([{ key: 'claude', at: 1 }], [{ key: 'qwen', at: 2 }], { key: 'codex' }).map(m => m.key), ['codex', 'qwen', 'claude']);
  const wc = { isDestroyed: () => false, getURL: () => 'https://claude.ai/epitaxy', on: () => made.push(1), once: () => made.push(1), removeListener: () => made.pop(), executeJavaScript: code => {
    if (code.startsWith('window.__VenclaveInbox?.update(')) modelUpdates++;
    if (code.includes('window.__VenclaveInbox?.modelAssets(')) modelAssets++;
    return ev(code.replace('SURE = 5000', 'SURE = 700').replace("function claudeLogo() { return inScripts", "function claudeLogo() { if (window.failFixtureLogo) { window.logoAttempts++; return Promise.resolve(''); } return Promise.resolve('M50 5L56 38L85 22L66 47L96 52L65 60L81 86L55 70L48 97L42 68L16 87L32 61L4 55L32 48L15 24L41 38Z'); } function unusedLogo() { return inScripts")); } };
  const logs = [], ctx = { log: t => logs.push(t), modules: { fixture: { exports: { claudeCodeSessionManager: manager } } }, pluginDir: DIR, venclave: { get: async k => saved[k] ? JSON.parse(saved[k]) : null, set: async (k, v) => { saved[k] = JSON.stringify(v); } }, electron: { app: { on() {}, removeListener() {} }, webContents: { getAllWebContents: () => [wc] } } };
  const now = Date.now(), min = 60000;
  const one = (id, title, ago, more = {}, cwd = 'E:\\Projects\\Venclave') => ({ ref: { kind: 'code', id }, title, updatedAtMs: now - ago, isRunning: false, pendingPermissions: 0, liveStatus: 'idle', hasError: false, isUnread: false, isStarred: false, source: { kind: 'code', data: { cwd } }, ...more });
  const says = (cwd, postTurnSummary, more) => ({ source: { kind: 'code', data: { cwd, postTurnSummary, ...more } } }), scratch = 'C:\\x\\scratch-2026-12-25-445edc';
  let all = [one('p', 'Release checklist', 50 * min, { isStarred: true, ...says('E:\\Projects\\Venclave', { status_detail: 'Version 0.1.7 is ready to check' }) }), one('q', 'Fix the login page', 2 * min, { isUnread: true, ...says(scratch, { status_category: 'need_input', status_detail: 'old', needs_action: 'Allow the test server' }) }),
    one('d', 'Write the inbox plugin', 9 * min, { isUnread: true, ...says(scratch, { status_detail: 'Rows are aligned\n and tested' }) }), one('f', 'Build fails on Windows', 40 * min, { isUnread: true, hasError: true }, 'E:\\Projects\\Storage'),
    one('w', 'Port the parser', min, { isRunning: true, liveStatus: 'running', ...says('C:\\x', { status_detail: 'from the turn before' }, { repoInfo: { name: 'No folder' } }) }), one('i', 'Clean up the settings file', 3 * HOUR, { createdAtMs: Date.UTC(2026, 11, 3, 12) }, scratch), one('o', 'An old idea', 9 * DAY),
    one('n', 'Never began', 229 * DAY, { isRunning: true, liveStatus: 'running' })];
  const show = async chats => { all = chats; await ev(`show(${JSON.stringify(chats)})`); await nap(300); };
  const swap = (id, more) => show(all.map(c => c.ref.id === id ? { ...c, ...more } : c));
  const change = async (id, more) => { await over('#nav'); await swap(id, more); };   // with the mouse away from the list
  const list = () => ev(`[...document.querySelectorAll('#venclave-inbox .i-head,#venclave-inbox .i-chat')].map(e=>e.dataset.shelf?e.dataset.shelf+e.lastChild.textContent:e.dataset.chat+(e.sign.textContent&&':'+e.sign.textContent))`);
  const until = async (what, f) => { for (let i = 0; i < 60; i++) { if (await f()) return; await nap(100); } throw new Error('waited too long for ' + what); };
  let plugin = require(DIR);
  try {
    await show(all);
    await plugin.start(ctx); await until('the inbox', async () => (await list()).length);
    await nap(200);
    assert.deepEqual(await list(), ['Needs you2', 'q:Needs you', 'f:Failed', 'Working1', 'w:Working', 'Pinned1', 'p', 'Inbox2', 'd:Completed', 'i', 'Settled2'], 'a chat that never began does not work');
    manager.restartLosesWorkKind = c => c.work;
    manager.sessionLosableWork = { localWorkKind: c => c.local };
    manager.permissionBroker = { hasPendingFor: id => id === 'f' };
    manager.userDialogBroker = { hasPendingFor: id => id === 'i' };
    sessions.set('d', { work: 'background_task' });
    sessions.set('n', { local: 'agent_run' });
    sessions.set('f', { isRunning: true });
    sessions.set('i', { isRunning: true });
    await until('native task, old agent, permission and dialog', async () => {
      const rows = await list();
      return rows.includes('Working3') && rows.includes('d:Working') && rows.includes('n:Working') && rows.includes('f:Needs you') && rows.includes('i:Needs you');
    });
    // A loop that sleeps isn't work, and a check that breaks takes no other one along.
    sessions.set('d', { work: 'loop', local: 'loop' }); sessions.set('n', {});
    manager.restartLosesWorkKind = c => { if (c.isRunning) throw new Error('changed by an update'); return c.work; };
    await until('a sleeping loop, a broken check', async () => { const rows = await list(); return rows.includes('d:Completed') && rows.includes('f:Needs you') && rows.includes('i:Needs you'); });
    // One check says no and the other breaks: the sidebar knows that it works.
    const local = manager.sessionLosableWork; sessions.set('w', {}); await until('both say no', async () => !(await list()).includes('w:Working'));
    manager.sessionLosableWork = { localWorkKind: () => { throw new Error('changed by an update'); } };
    await until('one check unknown', async () => (await list()).includes('w:Working')); sessions.delete('w'); manager.sessionLosableWork = local;
    // It ended with a question in its text: no window waits, only Claude's summary says so.
    const asked = all.map(c => c.ref.id === 'd' ? { ...c, source: { data: { ...c.source?.data, postTurnSummary: { status_category: 'need_input' } } } } : c), usual = all;
    await show(asked); await until('a question in the text', async () => (await list()).includes('d:Needs you'));
    sessions.set('d', { work: 'turn' }); await until('it works again', async () => (await list()).includes('d:Working')); sessions.set('d', {}); await show(usual);
    await until('no question any more', async () => (await list()).includes('d:Completed'));
    for (const id of ['d', 'n', 'f', 'i']) sessions.delete(id);
    delete manager.restartLosesWorkKind;
    await until('standalone sidebar fallback', async () => { const rows = await list(); return rows.includes('Working1') && rows.includes('i'); });

    assert.deepEqual(await ev(`[getComputedStyle(document.getElementById('recents')).display,document.getElementById('nav').offsetHeight>0]`), ['none', true]);
    // Line two: the folder and where the chat stands, what it needs when it asks, nothing old while it works, and never empty.
    const second = await ev(`Object.fromEntries([...document.querySelectorAll('.i-chat')].map(r => [r.dataset.chat, r.querySelector('.i-sign').textContent + '|' + r.querySelector('.i-says').textContent]))`);
    assert.match(second.i, /^\|Started .*3/); delete second.i;
    assert.deepEqual(second, { p: '|Venclave · Version 0.1.7 is ready to check', w: 'Working|', q: 'Needs you|Allow the test server', d: 'Completed|Rows are aligned and tested', f: 'Failed|Storage' });
    const line = () => ev(`document.querySelector('[data-chat=q] .i-more').textContent`), first = all.find(c => c.ref.id === 'q');
    // It asks in the middle of a turn: what it wanted after the last one is answered. A summary of another shape is left out.
    await swap('q', { isUnread: false, isRunning: true, liveStatus: 'awaiting', pendingPermissions: 1 }); assert.equal(await line(), 'Needs you');
    await swap('q', { isUnread: true, isRunning: false, liveStatus: 'idle', pendingPermissions: 0, createdAtMs: Date.UTC(2026, 11, 3, 12), ...says(scratch, { status_category: 'done', status_detail: 7, needs_action: {} }) });
    await until('the end of its turn', async () => /^CompletedStarted .*3/.test(await line()));
    await swap('q', first); assert.equal(await line(), 'Needs youAllow the test server');
    // One height, and everything on the two lines begins and ends at the same place.
    assert.deepEqual(await ev(`(() => { const all = [...document.querySelectorAll('.i-chat')], of = f => new Set(all.map(r => Math.round(f(r)))).size, box = e => e.getBoundingClientRect();
      return [of(r => r.offsetHeight), of(r => box(r.querySelector('.i-when')).right), of(r => box(r.querySelector('.i-name')).left), of(r => box(r.querySelector('.i-more')).left), of(r => box(r.querySelector('.i-models')).left), all.every(r => r.querySelector('.i-models').firstChild)]; })()`), [1, 1, 1, 1, 1, true]);
    const size = () => ev(`[document.querySelector('[data-chat=i]').offsetHeight,document.querySelector('[data-chat=i] .i-name').offsetWidth]`);
    const baseline = await size();
    sessions.set('w', { model: 'claude-opus-5' });
    const label = () => ev(`document.querySelector('[data-chat=w] .i-models')?.title`);
    await until('Claude in working row', async () => (await label()) === 'Claude (claude-opus-5)');
    sessions.get('w').model = 'gpt-5-codex';
    await until('Codex after switching', async () => (await label()) === 'Codex (gpt-5-codex), Claude');
    sessions.get('w').model = 'claude-opus-4-6[1m]';
    await until('Claude with context suffix', async () => (await label()) === 'Claude (claude-opus-4-6[1m]), Codex');
    sessions.get('w').model = undefined;
    await until('unknown current model hides stack', async () => (await label()) === '');
    const updates = modelUpdates;
    await nap(1150);
    assert.equal(modelUpdates, updates, 'unchanged polls do not resend rows');
    assert.equal(modelAssets, 1, 'assets are sent once per page load');
    await ev(`window.logoAttempts = 0; window.failFixtureLogo = true`);
    await plugin.stop(); await plugin.start(ctx);
    sessions.get('w').model = 'claude-opus-5';
    await until('first missing logo search', async () => await ev('window.logoAttempts') === 1);
    await nap(1150);
    assert.equal(await ev('window.logoAttempts'), 1, 'missing logo does not trigger a second search on the next poll');
    await ev('window.failFixtureLogo = false');
    await plugin.stop(); await plugin.start(ctx);
    await until('logo on fresh page', async () => (await label())?.startsWith('Claude ('));

    await ev(`__VenclaveInbox.modelIds = () => null; document.documentElement.style.setProperty('--cds-surface-0', '#0d0d0d')`);
    const brands = ['codex', 'deepseek', 'qwen', 'ollama', 'fixture'];
    const logos = Object.fromEntries(brands.map(k => [k, k === 'fixture' ? 'linear-gradient(white,white)' : 'url("data:image/svg+xml,' + encodeURIComponent(fs.readFileSync(path.join(DIR, '../Providers/logos', k + '.svg'), 'utf8')) + '")']));
    const entries = brands.map(k => ({ key: k, name: k, model: k + '-test' }));
    for (const count of [1, 2, 5]) {
      await ev(`__VenclaveInbox.models(${JSON.stringify({i: entries.slice(0, count), d: entries.slice(1, 3), p: entries.slice(2, 3), q: [{ key: 'claude', name: 'Claude', model: 'claude-opus-5' }], w: entries.slice(0, 1), f: entries.slice(1, 2)})},${JSON.stringify(logos)})`);
      await until('model logos', async () => (await ev(`document.querySelector('[data-chat=i] .i-models').textContent + document.querySelector('[data-chat=i] .i-models').children.length`)) === (count > 1 ? count + '2' : '1'));
      assert.deepEqual(await size(), baseline);
    }
    assert.deepEqual(await ev(`(()=>{let s=document.querySelector('[data-chat=i] .i-models');return [s.textContent,s.title,s.getAttribute('aria-label')]})()`), ['5', 'codex (codex-test), deepseek, qwen, ollama, fixture', 'codex (codex-test), deepseek, qwen, ollama, fixture']);
    await shot('dark');
    unregister();
    await ev(`document.documentElement.dataset.mode='light';document.documentElement.style.cssText='--cds-surface-0:#f7f6f2;--cds-surface-1:#fff;--cds-text-primary:#282622;--cds-text-secondary:#605c56;--cds-fill-secondary:#ddd9d2;--cds-fill-ghost-hover:#eae7df;--cds-fill-ghost-selected:#dfdcd3'`);
    assert.deepEqual(await size(), baseline);
    await shot('light');
    await ev(`document.documentElement.dataset.mode='dark';document.documentElement.style.cssText='';__VenclaveInbox.models({}, {})`);
    await nap(150);
    await over('[data-chat=d]'); await shot('claude-inbox');

    // While the mouse moves over the list nothing changes its place, only what it says. A moment later, or once the mouse is gone, it does.
    const calm = await list();
    await over('[data-chat=i]'); await swap('i', { isUnread: true, hasError: true });
    assert.deepEqual((await list()).map(x => x.split(':')[0]).filter(x => x.length === 1), calm.map(x => x.split(':')[0]).filter(x => x.length === 1));
    await until('its new place', async () => (await list()).indexOf('i:Failed') === 2 || (await list()).indexOf('i:Failed') === 3);
    await over('[data-chat=q]'); await swap('i', { isUnread: false, hasError: false });
    assert((await list()).indexOf('i') < 4, 'it waits');
    await over('#nav'); await nap(250);
    assert((await list()).indexOf('i') > 6, 'the mouse is gone');

    // Opened the way Claude does it.
    await click('[data-chat=d] .i-open');
    assert.deepEqual(await ev('opened'), ['code d true']);
    // React shows the other version now: read again, not the old one.
    await change('d', { isUnread: false });
    assert.equal((await list())[8], 'd');
    await nap(2600);   // nothing changed for longer than the pause
    await change('w', { isRunning: false, liveStatus: 'idle', isUnread: true, updatedAtMs: Date.now() });
    assert((await list()).includes('w:Working'), 'a moment between two turns is still work');
    await until('the end of its work', async () => (await list()).includes('w:Completed'));
    assert.deepEqual((await list()).slice(3, 7), ['Pinned1', 'p', 'Inbox3', 'w:Completed']);

    // It goes on by itself after its turn: that is work, too.
    const data = all.find(c => c.ref.id === 'w').source;
    await change('w', { isUnread: false, source: { ...data, data: { ...data.data, hasBackgroundActivity: true, goesOnByItself: true } } });
    assert((await list()).includes('w:Working'));
    await change('w', { isUnread: true, source: data }); await until('the end', async () => (await list()).includes('w:Completed'));

    // Dragged out: Claude's own row gets the press where the mouse was, and the drop. Nothing is opened by it.
    const from = await page.drag('[data-chat=i] .i-open', [[200, 300], [420, 320], [500, 400]]);
    assert.deepEqual(await ev('press.splice(0)'), ['down code:i true', 'up 500,400']);
    await until('that it was opened', async () => saved.inbox && JSON.parse(saved.inbox).chats.i?.used);
    // Let go in the sidebar it goes back to where it began, since Claude's rows there can't be seen.
    const again2 = await page.drag('[data-chat=i] .i-open', [[200, 300], [150, 500]]);
    assert.deepEqual(await ev('press.splice(0)'), ['down code:i true', `up ${Math.round(again2.x)},${Math.round(again2.y)}`]);
    assert.deepEqual(await ev(`[opened.length,document.getElementById('recents').getAttribute('style'),getComputedStyle(document.getElementById('recents')).display]`), [1, '', 'none']);

    // Settled with its button, which opens nothing; there again when it is written to.
    await click('[data-chat=d] [data-act=settle]'); await nap(100);
    assert(!(await list()).includes('d'));
    assert.equal((await ev('opened')).length, 1);
    await click('[data-shelf=Settled]');
    assert.deepEqual((await list()).slice(-3), ['d', 'o', 'n']);
    await change('d', { isRunning: true, liveStatus: 'running', updatedAtMs: Date.now() });
    assert.deepEqual((await list()).slice(3, 5), ['Working1', 'd:Working']);
    assert.deepEqual((await list()).slice(-3), ['Settled2', 'o', 'n']);

    // Snoozed from the menu, with the keyboard; Escape only closes it and says nothing to Claude.
    await ev(`window.heard=0;addEventListener('keydown',e=>{if(e.key==='Escape')heard++})`);
    await click('[data-chat=i] [data-act=later]'); await shot('claude-inbox-snooze');
    await key('Escape', 27);
    assert.deepEqual(await ev(`[!!document.getElementById('venclave-inbox-menu'),heard]`), [false, 0]);
    await click('[data-chat=i] [data-act=later]'); await key('ArrowDown', 40); await key('Enter', 13); await nap(100);
    if (await ev(`!!document.getElementById('venclave-inbox-menu')`)) await click('#venclave-inbox-menu button:nth-of-type(2)');
    await click('[data-shelf=Snoozed]');
    let l = await list(), at = l.indexOf('Snoozed1');
    assert.equal(l[at + 1], 'i');
    assert.equal(await ev(`document.querySelector('[data-chat=i] .i-when').textContent`), 'in 3h');
    await change('i', { pendingPermissions: 1, liveStatus: 'awaiting' });
    assert((await list()).includes('i:Needs you') && !(await list()).includes('Snoozed1'), 'a question brings it back');
    await change('i', { pendingPermissions: 0, liveStatus: 'idle' });

    // The right click has everything.
    await click('[data-chat=i]', 'right'); await shot('claude-inbox-menu');
    await ev(`[...document.querySelectorAll('#venclave-inbox-menu button')].find(b=>b.textContent==='Pin').click()`); await nap(100);
    assert.deepEqual((await list()).filter(x => /^(Pinned|i|p$)/.test(x)), ['Pinned2', 'i:Back', 'p']);

    // What was done is kept, also when the plugin starts again, and a time that is over brings a chat back.
    await until('the file', async () => saved.inbox && JSON.parse(saved.inbox).chats.i.pinned);
    const before = JSON.parse(saved.inbox);
    before.chats.f = { snoozed: Date.now() + 1500, since: Date.now(), touched: Date.now() };
    before.chats.gone = { settled: 1, touched: 1 };
    saved.inbox = JSON.stringify(before);
    await plugin.stop(); await nap(100);
    assert.equal(made.length, 0, 'nothing is left listening');
    assert.deepEqual(await ev(`[!!document.getElementById('venclave-inbox'),getComputedStyle(document.getElementById('recents')).display]`), [false, 'block'], "Claude's own list is there again");
    for (const f of Object.keys(require.cache)) if (f.startsWith(path.resolve(DIR))) delete require.cache[f];
    plugin = require(DIR);
    await plugin.start(ctx); await until('the inbox', async () => (await list()).length);
    assert((await list()).includes('Snoozed1'));
    await until('the time', async () => (await list()).includes('f:Failed'));
    await until('the file', async () => !JSON.parse(saved.inbox).chats.gone);

    // Claude builds its sidebar anew, and later there are no chats to be read: then its own list shows.
    await ev(`(()=>{const r=document.getElementById('recents');const n=r.cloneNode(true);r.replaceWith(n)})()`); await show(all); await nap(300);
    assert((await list()).length > 5);
    assert.equal(await ev(`document.querySelectorAll('#venclave-inbox').length`), 1);
    await click('[data-act=switch]');
    assert.deepEqual([await list(), await ev(`getComputedStyle(document.getElementById('recents')).display`)], [[], 'block']);
    await click('[data-act=switch]');
    assert((await list()).length > 5);
    // A write that fails once isn't the last one.
    const set = ctx.venclave.set, shout = console.error; let failed = 0;
    console.error = () => {}; ctx.venclave.set = async () => { failed++; throw new Error('EPERM'); };
    await click('[data-shelf=Pinned]'); await until('the failure', async () => failed);
    ctx.venclave.set = set; console.error = shout;
    await click('[data-shelf=Pinned]'); await click('[data-shelf=Pinned]');
    await until('the file', async () => JSON.parse(saved.inbox).folded.Pinned === true);
    await click('[data-shelf=Pinned]');

    // Work alone is never written down, or two windows that see it differently would answer each other for ever.
    let writes = 0; const count = ctx.venclave.set; ctx.venclave.set = async (k, v) => { writes++; return count(k, v); };
    const same = all; for (let i = 0; i < 4; i++) { await change('p', { isRunning: i % 2 === 0, updatedAtMs: Date.now() }); await nap(i % 2 ? 2200 : 0); }
    await show(same); await nap(2300); assert.equal(writes, 0); ctx.venclave.set = count;

    // While it runs: no chats, no way to open them, or no list at all. Never the old rows.
    const native = async what => { await nap(300); assert.deepEqual([await list(), await ev(`getComputedStyle(document.getElementById('recents')).display`)], [[], 'block'], what); };
    const full = all;
    await show([]); await native('no chats');
    await show(full); assert((await list()).length > 5);
    await ev(`delete now.list.memoizedProps.onOpen;document.getElementById('native').append('x')`); await native('no way to open them');
    await show(full); assert((await list()).length > 5);
    await ev(`document.getElementById('native').removeAttribute('data-recents-list');document.getElementById('native').append('x')`); await native('no list');
    await ev(`document.getElementById('native').setAttribute('data-recents-list','')`); await show(full); assert((await list()).length > 5);

    // An update that opens chats another way: Claude's own list shows, not one that does nothing.
    await plugin.stop(); await ev('delete now.list.memoizedProps.onOpen'); await plugin.start(ctx); await nap(600);
    assert.deepEqual([await list(), await ev(`getComputedStyle(document.getElementById('recents')).display`)], [[], 'block']);
    if (shots) {
      const os = require('os'), { monitorEventLoopDelay } = require('perf_hooks');
      const home = fs.mkdtempSync(path.join(shots, 'load-'));
      const folder = path.join(home, '.claude', 'projects', 'fixture');
      fs.mkdirSync(folder, { recursive: true });
      const cli = '11111111-1111-4111-8111-111111111111';
      const file = path.join(folder, cli + '.jsonl');
      const line = JSON.stringify({ type: 'assistant', message: { model: 'qwen3', content: 'x'.repeat(1024 * 1024) } }) + '\n';
      const fd = fs.openSync(file, 'w');
      try { for (let i = 0; i < 200; i++) fs.writeSync(fd, line); } finally { fs.closeSync(fd); }
      const bytes = fs.statSync(file).size, originalHome = os.homedir;
      const delay = monitorEventLoopDelay({ resolution: 1 });
      try {
        plugin.stop();
        const { Gate } = require('../src/tools/languages/gate');
        const gate = new Gate('Inbox', { electron: ctx.electron, dataDir: home, log() {} });
        try {
          for (const count of [300, 200]) {
            sessions.clear();
            const load = Array.from({ length: count }, (_, i) => one('load' + i, 'Fixture ' + i, min));
            for (const c of load) sessions.set(c.ref.id, { model: 'claude-opus-5', cliSessionId: count === 200 ? (c.ref.id === 'load0' ? cli : 'missing-' + c.ref.id) : undefined });
            let saves = 0;
            const venclave = { ...gate.api, set(key, value) { if (key === 'modelHistory') saves++; return gate.api.set(key, value); } };
            await show(load);
            delay.reset(); delay.enable();
            os.homedir = () => home;
            try { await plugin.start({ ...ctx, venclave }); } finally { os.homedir = originalHome; }
            const savedAll = () => gate.api.get('modelHistory');
            await until('one history batch', async () => {
              const rows = await savedAll();
              return Object.keys(rows || {}).length === count && (count === 300 || rows.load0.past?.offset === bytes);
            });
            await until('all model rows', async () => await ev(`document.querySelectorAll('.i-models[aria-label]').length`) === count);
            const mainMs = delay.max / 1e6;
            console.log(`${count} chats ${count === 300 ? 'without CLI IDs' : 'with CLI IDs and 200 MiB backfill'}: Node peak loop delay ${mainMs.toFixed(2)} ms, ${saves} history save(s)`);
            assert(mainMs < 50); assert.equal(saves, 1);
            if (count === 200) {
              sessions.get('load0').cliSessionId = undefined;
              await until('old AI after CLI ID vanishes', async () => (await savedAll()).load0.past?.offset === 0);
              assert.equal((await savedAll()).load0.past.models[0].key, 'qwen');
              sessions.get('load0').cliSessionId = '22222222-2222-4222-8222-222222222222';
              await until('old AI after CLI ID changes', async () => (await savedAll()).load0.cli === sessions.get('load0').cliSessionId);
              assert.equal((await savedAll()).load0.past.models[0].key, 'qwen');
            }
            plugin.stop(); delay.disable();
          }
        } finally { gate.close(); }
      } finally { delay.disable(); plugin.stop(); fs.rmSync(home, { recursive: true }); }
    }
    // A list of chats that can't be read is told. No local chat, or a list that reads well, is no fault.
    plugin.stop(); await nap(100); sessions.clear(); await ev(`show([]);0`); await plugin.start(ctx);
    const look = async js => { await ev(`${js};document.body.append(document.createElement('i'));0`); await nap(1500); return logs.filter(l => /is missing/.test(l)); };
    assert.deepEqual(await look('0'), [], 'no chats');
    assert.deepEqual(await look(`show(${JSON.stringify([one('local_1', 'One', min)])})`), [], 'read well');
    const told = await look(`now.list.memoizedProps.onOpen=null;document.querySelector('#native [data-row-key]').title='x'`);
    assert.equal(told.length, 1, told.join()); assert.match(told[0], /"the chats in the sidebar" is missing in the page\. Without it: the inbox/);
    plugin.stop(); await nap(100);
    console.log('inbox ok');
    return 0;
  } catch (e) { console.log(e.stack); return 1; } finally { plugin.stop(); await page.close(); }
})().then(code => process.exit(code));
