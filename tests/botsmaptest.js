// The crew map in the real panel with the real Bots page script, fed with made-up crews. Pass a folder for pictures.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { EventEmitter } = require('events');
const edge = require('./edge');
const { plugin: makePlugin } = require('../plugins/Bots');

const P = path.resolve(__dirname, '../plugins/PluginsV2') + path.sep;
const files = JSON.parse(/\[('mark\.js'.*?)\]/.exec(fs.readFileSync(P + 'index.js', 'utf8'))[0].replace(/'/g, '"'));
const ui = '(function(){' + files.map(f => fs.readFileSync(P + f, 'utf8')).join('\n') + '\n})();';
const html = `<!doctype html><html data-mode=dark><meta charset=utf8><style>:root{--cds-surface-1:#151515;--cds-surface-2:#1f1f1f;--cds-text-primary:#efefef;--cds-text-secondary:#c2c2c2;--cds-border-line:#ffffff1f;--cds-fill-ghost-hover:#ffffff14;--cds-fill-accent:#9b74ec;--cds-clay:#9b74ec}
  body{margin:0;background:#151515;color:#eee;font:14px "Segoe UI"} button{color:inherit}</style><body>
  <script>window.keys=new Set();window.watched=new Set();{const add=addEventListener,drop=removeEventListener;window.addEventListener=(t,f,o)=>{if(t==='keydown')keys.add(f);add(t,f,o)};window.removeEventListener=(t,f,o)=>{if(t==='keydown')keys.delete(f);drop(t,f,o)};
    window.ResizeObserver=class extends ResizeObserver{observe(e){if(e.matches('.vmap,.vm-stage'))watched.add(this);super.observe(e)}disconnect(){watched.delete(this);super.disconnect()}}}
  window.errors=[];onerror=m=>{errors.push(m)};onunhandledrejection=e=>errors.push(String(e.reason));
  ${ui.replace(/<\/script/g, '<\\/script')}
  __ClaudePluginsV2.render({plugins:[],themes:[],fonts:[],versions:{}});</script>`;
class Port { postMessage() {} close() {} }

const now = Date.now();
const member = (id, extra) => ({ id, parent: null, name: id, part: `The part of ${id}`, ai: 'Claude Sonnet', state: 'working', now: `Works on ${id}`, since: now, ...extra });
const finding = (n, by, kind, text) => ({ n, by, name: by || 'lead', kind, about: '', text, at: now - (100 - n) * 1000 });
const crew = (members, extra) => ({ v: 1, chat: 'local_a', at: now, title: 'Build a ticket shop', live: true, lead: { state: 'working', now: 'Splitting the shop into parts' }, members, jobs: [], findings: [], ...extra });
const three = crew([member('parser'), member('painter', { ai: 'Codex gpt-6', state: 'waiting' }), member('checker', { ai: '', state: 'expected', now: '' })],
  { jobs: [{ id: 1, task: 'Buy button', owner: 'parser' }, { id: 2, task: 'Phone layout', owner: null }], findings: [finding(1, 'parser', 'finding', 'Ticket ids are stable'), finding(2, 'painter', 'failed', 'Two seats overlap at 390 px')] });
const many = n => crew(Array.from({ length: n }, (_, i) => member('helper-' + (i + 1), { parent: i < 3 ? null : 'helper-' + (1 + i % 3), state: ['working', 'waiting', 'done', 'failed', 'stopped', 'expected'][i % 6] })),
  { findings: Array.from({ length: 100 }, (_, i) => finding(i + 1, 'helper-1', 'finding', 'A finding with some length to it. '.repeat(i === 99 ? 110 : 4))) });

(async () => {
  const shots = process.argv[2] || process.env.MAP_SHOTS;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bots-map-')), logs = [], commands = [];
  const plugin = makePlugin((_p, _a, _o, cb) => { setTimeout(() => cb(null, '[]', ''), 10); return { kill() {} }; });
  const page = await edge(html, { width: 1000, height: 860, offline: true, shots }), { ev, nap, click } = page;
  let script = '', asked = '', whole = [];
  // The app's side: the list to everyone, one crew to who asks for it.
  const serve = () => { const c = whole.find(x => x.chat === asked); if (c) ev(`__VenclaveBots.take(${JSON.stringify({ crew: c }).replace(/</g, '\\u003c')})`).catch(() => {}); };
  const wc = Object.assign(new EventEmitter(), { isDestroyed: () => false, getURL: () => 'https://claude.ai/', isFocused: () => true, executeJavaScript: async code => {
    if (code.startsWith('window.__VenclaveBots ? __VenclaveBots.take(')) return;   // the test is the app: the only data is its own
    if (code.includes('const VenclaveBots =')) script = code;
    const answer = await ev(code);
    if (answer?.do) { commands.push(answer); if (answer.do === 'crew') { asked = answer.id; serve(); } }
    return answer;
  } });
  // Rows out of sight are not laid out, so the board is read by its text.
  const words = q => ev(`[...document.querySelectorAll(${JSON.stringify(q)} + ' h3,' + ${JSON.stringify(q)} + ' p,' + ${JSON.stringify(q)} + ' small,' + ${JSON.stringify(q)} + ' small b,' + ${JSON.stringify(q)} + ' .vm-item>span')].map(e => e.matches('small') ? '' : e.textContent).join(' ').replace(/\\s+/g, ' ').trim()`);
  const text = q => ev(`(document.querySelector(${JSON.stringify(q)})?.innerText || '').replace(/\\s+/g, ' ').trim()`);
  const until = async (what, fn) => { for (const end = Date.now() + 8000; Date.now() < end; await nap(50)) { const v = await fn(); if (v) return v; } throw new Error(`never: ${what}\npage: ${await text('body')}\nerrors: ${await ev('errors.join()')}\nlogs: ${logs.join()}`); };
  const take = async crews => {
    whole = crews;
    const list = crews.map(c => ({ chat: c.chat, title: c.title, live: c.live, at: c.at, members: c.members.length, working: c.members.filter(m => m.state === 'working').length }));
    await ev(`__VenclaveBots.take(${JSON.stringify({ bots: [], mine: [], sounds: false, crews: list }).replace(/</g, '\\u003c')})`);
    const shown = crews.find(c => c.chat === asked);
    if (shown) await ev(`__VenclaveBots.take(${JSON.stringify({ crew: shown }).replace(/</g, '\\u003c')})`);
  };
  const count = q => ev(`document.querySelectorAll(${JSON.stringify(q)}).length`);
  const shot = async name => { if (shots) { await nap(700); await page.shot(name); } };
  const size = async (width, height = 860) => { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await nap(300); };
  // A card must not lie on another, and no word may stick out of its card.
  const clean = () => ev(`(() => { const all = [...document.querySelectorAll('.vm-node,.vm-you')].map(e => [e.dataset.control || 'you', e.getBoundingClientRect(), e]), bad = [];
    all.forEach(([n, a, e], i) => { all.slice(i + 1).forEach(([m, b]) => { if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) bad.push(n + ' on ' + m); });
      for (const c of e.querySelectorAll('.vm-text>*,.vm-state span')) { const r = c.getBoundingClientRect(); if (r.width && (r.right > a.right + 1 || r.bottom > a.bottom + 1)) bad.push(n + ' spills ' + c.textContent.slice(0, 20)); } });
    return bad.join('; '); })()`);
  const room = () => ev(`document.querySelector('.vm-zoom').getBoundingClientRect().top - Math.max(...[...document.querySelectorAll('.vm-node')].map(e => e.getBoundingClientRect().bottom))`);
  // Text in a card keeps some air under it.
  const air = () => ev(`Math.min(...[...document.querySelectorAll('.vm-node')].map(e => (e.getBoundingClientRect().bottom - e.querySelector('.vm-state').getBoundingClientRect().bottom) / (e.getBoundingClientRect().height / e.offsetHeight)))`);
  // What a changed tree costs: the layout, with every card already there.
  const lay = async (name, parent) => {
    const members = n => Array.from({ length: n }, (_, i) => member('deep-' + i, { parent: parent(i) == null ? null : 'deep-' + parent(i) }));
    const n = name.startsWith('20') ? 20 : 50, first = crew(members(n)), moved = { ...first, members: first.members.map((m, i) => i === n - 1 ? { ...m, parent: null } : m) };
    await take([first]); await nap(300);
    const ms = await ev(`(async () => { let best = 1e9; for (const c of [${JSON.stringify(moved)}, ${JSON.stringify(first)}, ${JSON.stringify(moved)}]) { const t = performance.now(); __VenclaveBots.take({ crew: c }); await 0; await 0; best = Math.min(best, performance.now() - t); } return best; })()`);
    console.log(`${name}: ${ms.toFixed(1)} ms`); assert(ms < 10, `${name} takes ${ms.toFixed(0)} ms to lay out`);
  };
  try {
    await plugin.start({ userDir: root, log: m => logs.push(m), modules: { chat: { exports: { claudeCodeSessionManager: { sessions: new Map() } } } }, electron: { app: new EventEmitter(), MessageChannelMain: class { port1 = new Port(); port2 = new Port(); }, webContents: { getAllWebContents: () => [wc] }, shell: { openExternal: async () => {} } },
      venclave: { setting: async () => false, notice: async () => {} } });
    await until('the page script', () => ev('!!window.__VenclaveBots'));
    const off = () => ev(`__VenclaveBots.take({ bots: [], mine: [], sounds: false })`), tabs = () => text('.v-views');
    await ev('__ClaudePluginsV2.open("bots")');
    // What the map has put into the page: stylesheet, root, window listeners beyond the Bots page's own, observers.
    const traces = () => ev(`[document.querySelectorAll('#ven-map,.vmap').length, keys.size - own, watched.size].join()`);
    await off(); await ev('window.own = keys.size');
    assert.doesNotMatch(await tabs(), /Map/, 'Crews off: no tab'); assert.equal(await traces(), '0,0,0', 'Crews off: nothing of the map');
    await take([]); assert.match(await tabs(), /Bots ?Map/, 'Crews on: the tab'); assert.equal(await traces(), '1,0,0', 'tab not shown: no listeners');
    await ev('__ClaudePluginsV2.open("crewmap")');
    assert.match(await text('.vm-empty'), /No crew yet.*Ask Claude/); await shot('empty-on');
    await until('listening while shown', async () => await traces() === '2,1,1');
    await ev(`[...document.querySelectorAll('.v-views button')].find(b => b.innerText === 'Plugins').click()`); await until('quiet when left', async () => await traces() === '1,0,0');
    await ev(`[...document.querySelectorAll('.v-views button')].find(b => b.innerText === 'Map').click()`);
    for (let i = 0; i < 3; i++) {
      await off(); assert.doesNotMatch(await tabs(), /Map/); assert.equal(await traces(), '0,0,0', 'switched off while open');
      await take([]); assert.match(await tabs(), /Bots ?Map/); await ev('__ClaudePluginsV2.open("crewmap")');
      await until('on again', async () => await traces() === '2,1,1');
    }
    await take([]); assert.match(await tabs(), /Bots ?Map/);
    await ev('__ClaudePluginsV2.open("crewmap")');

    await take([crew([member('scout')], { chat: 'local_one' })]);
    await until('one helper', async () => await count('.vm-node') === 2);
    assert.equal(await clean(), ''); await shot('one');

    await take([three]);
    await until('three helpers', async () => await count('.vm-node') === 4);
    assert.equal(await count('.vm-petal'), 0, 'nothing travels on a first load');
    assert.equal(await clean(), '');
    assert.equal(await count('.vmap input, .vmap textarea'), 0, 'read only');
    assert.doesNotMatch(await text('.vmap'), /Asks|needs you/i);
    assert.equal(await count('.vm-node .vm-ai:not([hidden])'), 2, 'no AI, no chip');
    assert.match(await text('[data-control="vm-node checker"]'), /Not started yet/);
    assert.match(await words('.vm-board'), /Board Free to take: Phone layout painter Two seats overlap.*parser Ticket ids/); assert.match(await ev(`document.querySelector('.vm-board small').textContent`), /^painterFailed try · /);
    await until('faces', () => ev(`[...document.querySelectorAll('.vm-node canvas')].every(c => c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 200))`));
    await shot('three-dark');
    assert(await room() >= 10, `the zoom bar is ${await room()} px from the lowest card`); assert(await air() >= 8, `${await air()} px under the state`);

    // A handover and a new job travel, once.
    const later = { ...three, jobs: [...three.jobs, { id: 3, task: 'Refunds', owner: 'painter' }], findings: [...three.findings, finding(3, 'parser', 'handover', 'Ticket list done')] };
    await take([later]); assert.equal(await count('.vm-petal'), 2); await until('landed', async () => !await count('.vm-petal'));
    await take([later]); assert.equal(await count('.vm-petal'), 0, 'the same news does not travel twice');
    // Reduced motion: the news is there, nothing travels.
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await take([{ ...later, findings: [...later.findings, finding(8, 'painter', 'handover', 'Quietly')] }]);
    assert.equal(await count('.vm-petal'), 0); assert.match(await words('.vm-board'), /Quietly/);
    await page.send('Emulation.setEmulatedMedia', { features: [] }); await take([later]);

    // The side panel stays while news comes in.
    await click('[data-control="vm-node parser"]');
    assert.match(await words('.vm-side'), /parser.*Working · Claude Sonnet.*The part of parser.*Jobs Buy button.*Ticket list done.*Ticket ids/);
    await shot('side');
    await take([{ ...later, members: later.members.map(m => m.id === 'parser' ? { ...m, state: 'done', now: 'Handed over' } : m), findings: [...later.findings, finding(4, 'parser', 'finding', 'One more thing')] }]);
    assert.match(await words('.vm-side'), /Done · Claude Sonnet.*Handed over.*One more thing/);
    await click('.vm-side .vm-btn'); assert.equal(await ev(`document.querySelector('.vm-side').hidden`), true);

    // Somebody silent for long is not shown as working.
    await take([crew([member('quiet', { since: now - 12 * 60000 - 1000 })])]);
    assert.match(await text('[data-control="vm-node quiet"]'), /Silent for 12 min/); assert.match(await text('.vm-sum'), /0 of 1 working/);

    // Words written by AIs stay words.
    const evil = '<script>errors.push(1)</script><img src=x onerror=errors.push(2)>';
    await take([crew([member('x', { name: evil, part: evil, now: evil, ai: evil }), member('long', { name: 'A-very-long-helper-name-'.repeat(5), ai: 'An AI with a very long name '.repeat(4), now: 'word'.repeat(50) })], { title: evil, findings: [finding(1, 'x', 'finding', evil)] })]);
    assert.equal(await count('.vmap img, .vmap script'), 0); assert.match(await words('.vm-board'), /<script>/); assert.equal(await clean(), ''); await shot('long-and-script');

    // Several chats: the live one first, old ones say when they ended.
    const old = crew([member('gone')], { chat: 'local_old', title: 'Yesterday’s work', live: false, at: now - 86400000 });
    await take([old, three]);
    await until('the live one', async () => asked === 'local_a' && await count('.vm-node') === 4);
    assert.match(await ev(`[...document.querySelector('.vm-head select').options].map(o => o.text).join(' | ')`), /^Build a ticket shop \| Yesterday’s work · ended /);
    await ev(`(() => { const s = document.querySelector('.vm-head select'); s.value = 'local_old'; s.dispatchEvent(new Event('change')); })()`);
    await until('the old one', async () => asked === 'local_old' && await count('[data-control="vm-node gone"]'));
    assert.match(await text('.vm-sum'), /^Ended /); assert.match(await text('[data-control="vm-node gone"]'), /Stopped/); await shot('ended');
    await ev(`(() => { const s = document.querySelector('.vm-head select'); s.value = 'local_a'; s.dispatchEvent(new Event('change')); })()`);
    await until('back', async () => await count('.vm-node') === 4);

    // Nothing runs while the tab isn't shown, and what arrived meanwhile does not fly in later.
    await ev(`[...document.querySelectorAll('.v-views button')].find(b => b.innerText === 'Plugins').click()`); await nap(200);
    await take([{ ...three, findings: [...three.findings, finding(9, 'parser', 'handover', 'While you were away')] }]);
    assert.equal(await count('.vmap'), 0);
    await until('told that the tab was left', () => commands.at(-1)?.do === 'crew' && commands.at(-1).id === '');
    await ev(`[...document.querySelectorAll('.v-views button')].find(b => b.innerText === 'Map').click()`);
    await until('asked again', () => asked === 'local_a'); await nap(200);
    assert.equal(await count('.vm-petal'), 0);

    // Thirty helpers in two levels, a hundred findings: the first opening, timed.
    await ev('__ClaudePluginsV2.close()');
    await until('told that the panel closed', () => commands.at(-1)?.id === '');
    await take([many(30)]);
    await ev(`window.long = []; new PerformanceObserver(l => long.push(...l.getEntries().map(e => e.duration))).observe({ type: 'longtask' })`);
    asked = ''; const opening = await ev(`(async () => { const t = performance.now(); __ClaudePluginsV2.open('crewmap'); document.querySelector('.vmap').offsetHeight; const ms = performance.now() - t; await new Promise(r => setTimeout(r, 2500)); return ms; })()`);
    const longest = await ev('Math.max(0, ...long)'), update = await ev(`(() => { const crew = ${JSON.stringify(many(30))}; crew.members[5].now = 'Changed'; const t = performance.now(); __VenclaveBots.take({ crew }); document.body.offsetHeight; return performance.now() - t; })()`);
    console.log(`30 helpers: open ${opening.toFixed(0)} ms, longest task ${longest.toFixed(0)} ms, one change ${update.toFixed(1)} ms`);
    assert.equal(await count('.vm-node'), 31); assert.equal(await count('.vm-board .vm-item'), 100); assert.equal(await clean(), ''); await shot('thirty');
    const kept = await ev(`(() => { window.first = document.querySelector('[data-control="vm-node helper-1"]'); return true; })()`);
    await take([many(30)]); assert(kept && await ev(`window.first === document.querySelector('[data-control="vm-node helper-1"]')`), 'a card that did not change is the same one');
    await click('.vm-zoom button:nth-child(1)'); await click('.vm-zoom button:nth-child(1)'); await shot('thirty-small'); assert.equal(await clean(), '');
    for (let i = 0; i < 4; i++) await click('.vm-zoom button:nth-child(1)'); await shot('thirty-far');
    await click('.vm-zoom button:nth-child(4)');
    await ev(`document.querySelector('.vm-stage').focus()`); const zoomed = await text('.vm-zoom output'); await page.key('+', 187); assert.notEqual(await text('.vm-zoom output'), zoomed, 'keys zoom');

    // Narrow, light, another theme.
    await take([three]); await size(430, 780);
    await until('narrow', () => ev(`document.querySelector('.vmap').classList.contains('vm-narrow')`));
    await shot('narrow-dark'); assert.equal(await clean(), '');
    await click('.vm-head .vm-only'); assert.match(await words('.vm-board'), /Board.*Ticket ids/); await shot('narrow-board'); await click('.vm-board .vm-only');
    await click('[data-control="vm-node parser"]'); await shot('narrow-side'); await click('.vm-side .vm-btn');
    await ev(`document.documentElement.dataset.mode='light';document.documentElement.style.cssText='--cds-surface-1:#fff;--cds-surface-2:#faf9f7;--cds-text-primary:#222;--cds-text-secondary:#555;--cds-border-line:#0002;--cds-fill-ghost-hover:#0001;--cds-fill-accent:#d1477a;--cds-clay:#d1477a';document.body.style.background='#eee'`);
    await take([three]); await shot('narrow-light');
    await size(1000); await nap(300); assert.equal(await clean(), '');
    assert(await ev(`(() => { const s = document.querySelector('.vm-stage').getBoundingClientRect(); return [...document.querySelectorAll('.vm-node')].every(e => { const r = e.getBoundingClientRect(); return r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom; }); })()`), 'another width shows it all again'); await shot('three-light');
    await take([many(30)]); await shot('thirty-light'); await take([three]);

    await lay('20 in nested pairs', i => i < 2 ? null : (i >> 1) * 2 - 2);
    await lay('50 nested deep', i => i < 2 ? null : (i >> 1) * 2 - 2);
    await lay('50 flat', () => null);
    await take([three]); await nap(200);

    // A crew that comes alone leaves the bots as they were.
    await ev(`__VenclaveBots.take({ bots: [{ id: 'b1', name: 'Scout', on: true, found: [], projects: ['me/garden'], news: 0, state: 'waiting', kind: 0 }], mine: [], sounds: false, crews: [{ chat: 'local_a', title: 'Build a ticket shop', live: true }] })`);
    await ev(`__VenclaveBots.take(${JSON.stringify({ crew: three })})`);
    await ev(`[...document.querySelectorAll('.v-views button')].find(b => b.innerText === 'Bots').click()`);
    assert.match(await text('.b-home h2'), /Scout/, 'the bots stay');
    await ev(`[...document.querySelectorAll('.v-views button')].find(b => b.innerText === 'Map').click()`); await until('the map again', async () => await count('.vm-node') === 4);

    // Pressing the lead asks for its chat.
    await click('[data-control="vm-node "]');
    await until('the command', () => commands.some(c => c.do === 'chat'));
    assert.equal(commands.find(c => c.do === 'chat').id, 'local_a'); assert.equal(await count('#venclave'), 0, 'the panel is out of the way');

    // Loaded again, then gone: nothing of it stays, also the second time.
    await ev('__ClaudePluginsV2.open("crewmap")'); await take([three]); await nap(200);
    await ev(script); await ev(script);
    assert.equal(await count('#ven-map,.vmap'), 0, 'nothing of the map before Crews are on');
    await take([three]); assert.equal(await count('#ven-map'), 1); await ev('__ClaudePluginsV2.open("crewmap")'); await take([three]); assert.equal(await count('.vm-node'), 4);
    assert.equal(await ev('errors.join()'), ''); assert.deepEqual(logs, []);
    plugin.stop(); await until('all gone', async () => !await ev(`!!(window.__VenclaveBots || document.querySelector('.vmap,#ven-map') || [...document.querySelectorAll('.v-views button')].some(b => b.innerText === 'Map'))`));
    assert.equal(await ev('errors.join()'), '');
    console.log('Bots map ok');
  } finally { plugin.stop(); await page.close?.(); fs.rmSync(root, { recursive: true, force: true }); }
})().catch(e => { console.error(e.message || e); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 500));
