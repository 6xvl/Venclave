// The Limits plugin: the numbers, what it hears from a chat, and the popup on a ring built like Claude's.   node limitstest.js [folder for pictures]
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), { EventEmitter } = require('events');
const edge = require('./edge');
const DIR = path.join(__dirname, '../plugins/Limits'), { carried, rowsOf } = require(DIR + '/rows');
const H = 3600, soon = n => Math.round(Date.now() / 1000) + n * H, iso = n => new Date(soon(n) * 1000).toISOString();
const info = (five, week) => ({ status: 'allowed', unifiedWindows: { five_hour: { utilization: five, resetsAt: soon(3) }, seven_day: { utilization: week, resetsAt: soon(130) }, odd: { utilization: 1 } } });

// The numbers.
assert.deepEqual(carried(info(.09, .01)).map(w => [w.label, w.used]), [['five_hour', 9], ['seven_day', 1]]);
for (const bad of [null, {}, { unifiedWindows: {} }, { unifiedWindows: { five_hour: { utilization: 'x' } } }, { unifiedWindows: { five_hour: { utilization: -1 } } }]) assert.equal(carried(bad), null);
assert.equal(carried({ unifiedWindows: { five_hour: { utilization: 1.2, resetsAt: 9e15 } } })[0].resets, null);
const claude = { id: 'claude', name: 'Claude', kind: 'subscription', windows: [{ label: '5-hour limit', used: 8, resets: iso(4) }, { label: 'Weekly · all models', used: 97, resets: iso(60) }], ready: true };
const read = [claude, { id: 'codex', name: 'Codex', kind: 'subscription', windows: [{ label: 'weekly', used: 70, resets: iso(100) }] }, { id: 'local', name: 'Qwen', kind: 'free', windows: [] }, { id: 'deepseek', name: 'DeepSeek', kind: 'money', windows: [], why: '4.12 USD left, 0.00 CNY left (paid)' }];
const accounts = [{ id: 'claude-2', name: 'Claude 2' }, { id: 'claude-3', name: 'Work' }], seen = { 'claude-2': { at: Date.now(), windows: carried(info(.09, .01)) }, 'claude-9': { at: 1, windows: [] } };
let rows = rowsOf({ accounts, seen, read, here: 'claude-2' });
assert.deepEqual(rows.map(r => [r.id, r.here, r.windows.map(w => w.label + ' ' + w.left).join()]), [['claude-2', true, '5 hours 91,Week 99'], ['claude', false, '5 hours 92,Week 3'], ['claude-3', false, ''], ['codex', false, 'Week 30'], ['deepseek', false, '']]);
assert.equal(rows[2].why, 'Shows after its next answer'); assert.equal(rows[4].why, '4.12 USD left, paid as you go');
assert.deepEqual(rowsOf({ accounts, seen, read, here: 'claude-2', now: Date.now() + 5 * H * 1000 })[0].windows.map(w => [w.left, !!w.resets]), [[100, false], [99, true]], 'full again after its reset');
assert.deepEqual(rowsOf({ accounts: [], seen, read: [{ ...claude, windows: [], why: 'unknown' }, { id: 'deepseek', name: 'DeepSeek', kind: 'money', windows: [], why: 'not connected; paid' }], here: 'claude' }).map(r => r.why), ["Couldn't be read just now"]);

// A limit of the chat's own model counts, also when that model is blocked.
const { codexLimits } = require('../plugins/SmartRouter/limits');
const codex = { id: 'codex', name: 'Codex', kind: 'subscription', ...codexLimits({ rateLimits: { primary: { usedPercent: 5, windowDurationMins: 10080, resetsAt: soon(9) } }, rateLimitsByLimitId: { 'gpt-6': { ordinaryUsageAllowed: false }, 'gpt-5': { primary: { usedPercent: 60, windowDurationMins: 300 } } } }) };
const least = (here, model) => Math.min(...rowsOf({ accounts: [], seen: {}, read: [codex], here, model })[0].windows.map(w => w.left));
assert.deepEqual([least('codex', 'gpt-6'), least('codex', 'gpt-5'), least('codex', 'gpt-4'), least('claude', 'gpt-6')], [0, 40, 95, 95]);
assert.deepEqual(rowsOf({ accounts, seen, read: [{ ...codex, staleAt: 5 }, claude], readAt: 9, here: 'claude' }).map(r => [r.id, r.at]).filter(r => !/-/.test(r[0])), [['claude', 9], ['codex', 5]], 'each number knows its age');

const only = rowsOf({ accounts: [], seen: {}, readAt: 9, here: 'codex', model: 'gpt-6', read: [{ ...codex, windows: [] }] })[0];
assert.deepEqual([only.windows.map(w => [w.label, w.left, w.resets]), only.why, only.at], [[['This model is blocked', 0, null]], '', 9], 'only the model has a limit');

const html = `<!doctype html><meta charset=utf8><style>body{margin:0;background:#141313;color:#f3efec;font:13px "Segoe UI";--cds-clay:#d97757;--cds-surface-2:#1f1d1d;--cds-text-primary:#f3efec;--cds-text-danger:#fa8080}body.day{background:#f4f1ec;color:#25201d;--cds-surface-2:#fffdfb;--cds-text-primary:#25201d;--cds-text-danger:#c4302b}#bar{position:fixed;right:40px;bottom:20px;display:flex;gap:20px}</style>
<div id=bar><button id=ctx aria-haspopup=dialog aria-label="Context window"><svg width=14 height=14><circle data-ring-arc r=6></circle></svg></button><button id=ring aria-haspopup=dialog aria-label="Usage: Weekly · all models: 97%, Resets Fri 10:00 AM"><span><svg width=14 height=14 viewBox="0 0 14 14"><circle data-ring-arc cx=7 cy=7 r=6 fill=none stroke=red></circle></svg></span></button></div>
<script>var theirs = 0, hints = 0, ring = document.getElementById('ring'); ring.onclick = function () { theirs++; }; ring.onmouseenter = function () { hints++; };
  function react(id) { var top = { stateNode: {} }, f = { memoizedProps: { sessionRef: { id: id } }, return: top }; top.child = f; top.stateNode.current = top; ring['__reactFiber$x'] = f; } react('local_1');</script>`;

(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'venclave-limits-')), folder = process.argv[2], page = await edge(html, { width: 620, height: 640, shots: folder }), { ev, nap } = page;
  // Smart Router's readings are replaced: this test asks nobody.
  const router = require('../plugins/SmartRouter'), limits = require('../plugins/SmartRouter/limits'), was = [router.sources, router.connected, limits.reader];
  let reads = 0, give = read;
  router.sources = () => ({}); router.connected = () => () => [...accounts.map(a => ({ ...a, provider: 'claude' })), { id: 'codex', name: 'Codex', provider: 'codex', model: 'm' }]; limits.reader = () => async () => { reads++; return give; };
  require('../plugins/_core/ai-limits').give({ sources: router.sources, connected: router.connected, reader: limits.reader, planReader: limits.planReader });
  const app = Object.assign(new EventEmitter(), { sessions: new Map([['local_1', { model: 'claude-2:claude-opus-5-6' }], ['local_2', { model: 'claude-opus-5-6' }], ['local_3', { model: 'claude-3:claude-opus-5-6' }]]) });
  const wc = { isDestroyed: () => false, isFocused: () => true, getURL: () => 'https://claude.ai/x', on() {}, once() {}, removeListener() {}, executeJavaScript: c => ev(c.replaceAll('location.pathname', "(window.at || '')").replaceAll('SURE = 5000', 'SURE = 700')) };
  const plugin = require(DIR), logs = [], ctx = { pluginDir: DIR, userDir: home, log: t => logs.push(t), modules: { a: { exports: { claudeCodeSessionManager: app } } }, electron: { app: { on() {}, removeListener() {} }, webContents: { getAllWebContents: () => [wc] } } };
  const say = (sessionId, rate_limit_info) => app.emit('event', { type: 'message', sessionId, message: { type: 'rate_limit_event', rate_limit_info } });
  const text = () => ev(`(document.querySelector('.vl-box')||{innerText:''}).innerText`), until = async (what, why) => { for (let i = 0; i < 60; i++) { if (await ev(what)) return; await nap(50); } assert.fail(why); };
  try {
    plugin.start(ctx);
    await until(`!!document.querySelector('#ring .vl-ring')`, 'a blossom on the ring');
    assert.equal(await ev(`document.querySelectorAll('.vl-ring').length`), 1, 'only on the ring of the limits');
    assert.equal(await ev(`getComputedStyle(document.querySelector('#ring [data-ring-arc]').closest('svg')).display`), 'none');
    assert.equal(reads, 0, 'nobody is asked before the popup opens');
    assert.equal(await ev(`document.querySelector('.vl-ring').dataset.left`), 'null');

    // Only a further account's answers count, and they are kept.
    say('local_2', info(.5, .5)); say('local_1', { unifiedWindows: null }); assert.equal(fs.existsSync(home + '/data/Limits.json'), false);
    say('local_1', info(.09, .01));
    await until(`document.querySelector('.vl-ring').dataset.left === '91'`, 'the ring shows the account of the chat, not the first one');
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(home + '/data/Limits.json', 'utf8'))), ['claude-2']);

    await page.over('#ring'); await nap(500);
    assert.match(await ev(`(document.querySelector('.vl-tip')||{innerText:''}).innerText`), /Claude 2: 91% left[^]*5 hours, resets/); assert.equal(await ev('hints'), 0, "Claude's own hint stays away");
    await page.click('#ring'); await until(`/Codex\\n30%/.test((document.querySelector('.vl-box')||{innerText:''}).innerText)`, 'the readings arrive in the open popup');
    assert.equal(await ev('theirs'), 0); assert.equal(await ev(`!!document.querySelector('.vl-tip')`), false); assert.equal(reads, 1);
    assert.match(await text(), /^Claude 2this chat\n91%left/); assert.match(await text(), /DeepSeek\n4\.12 USD left, paid as you go/);
    await nap(300);
    const box = await ev(`(()=>{const r=document.querySelector('.vl-box').getBoundingClientRect(),c=document.querySelector('.vl-box canvas').getBoundingClientRect();return [r.left,r.top,innerWidth-r.right,c.left,c.top,c.width-r.width]})()`);
    assert.ok(box.every(x => x >= 0), 'all of it is on the screen: ' + box); assert.equal(box[5], 52);
    assert.deepEqual(await ev(`[...document.querySelectorAll('.vl-row')].map(r=>!!r.querySelector('.vl-logo'))`), [false, false, false, true, true], 'a logo for each AI; the test page has none of Claude');
    const below = `(()=>{const c=document.querySelector('.vl-box canvas'),d=c.getContext('2d').getImageData(0,c.height-68,c.width,68).data;let n=0;for(let i=3;i<d.length;i+=4)if(d[i])n++;return n})()`;
    let most = 0; for (let i = 0; i < 60 && most <= 20; i++) { most = await ev(below); await nap(60); }
    assert.ok(most > 20, 'petals fall out of the frame');
    await page.shot('open-early'); await nap(3500); await page.shot('open-dark'); assert.equal(await ev(below), 0, 'and nothing of them stays');
    // How long one picture takes, read back so that it is really drawn.
    if (folder) console.log('longest gap between pictures while it moves: ' + await ev(`new Promise(d=>{let l=performance.now(),m=0,n=0;(function f(t){const k=performance.now();m=Math.max(m,k-l);l=k;++n<90?requestAnimationFrame(f):d(m.toFixed(1)+' ms, without a graphics card')})()})`));

    // The chat goes on while it is open, and then gets another AI.
    say('local_1', info(.8, .3)); await until(`/^Claude 2this chat\\n20%/.test(document.querySelector('.vl-box').innerText)`, 'new numbers in the open popup');
    app.sessions.get('local_1').model = 'claude-opus-5-6';
    await until(`/^Claudethis chat\\n3%/.test(document.querySelector('.vl-box').innerText)`, 'the AI of the chat comes first'); await until(`document.querySelector('.vl-ring').dataset.left === '3'`, "the app's own number");
    await page.key('Escape', 27); await nap(250); assert.equal(await ev(`!!document.querySelector('.vl-box')`), false);

    // A limit without a reset has no date.
    app.sessions.get('local_1').model = 'codex:gpt-6'; give = [claude, { ...codex, windows: [] }]; await page.click('#ring'); await until(`/^Codexthis chat\\n0%/.test((document.querySelector('.vl-box')||{innerText:''}).innerText)`, 'a blocked model'); await page.click('#ring'); await nap(200);
    await page.over('#ctx'); await page.over('#ring'); await nap(500); assert.equal(await ev(`document.querySelector('.vl-tip').innerText`), 'Codex: 0% left\nThis model is blocked');
    app.sessions.get('local_1').model = 'claude-opus-5-6'; give = read; await until(`document.querySelector('.vl-ring').dataset.left === '3'`, 'Claude again'); await page.over('#ctx');
    // The same ring for a chat that isn't known yet, for none, and back.
    const ring = `[document.querySelectorAll('.vl-on,.vl-ring').length, document.querySelectorAll('.vl-box').length].join()`;
    await page.click('#ring'); assert.equal(await ev(ring), '2,1');
    await ev(`react(''),ring.setAttribute('aria-label','Usage: 5%'),0`); await until(`${ring} === '0,0'`, 'the popup goes with its chat, and the ring is the original'); 
    await page.click('#ring'); assert.equal(await ev('theirs'), 1); await ev(`theirs=0,react('local_1'),ring.setAttribute('aria-label','Usage: 97%'),0`); await until(`${ring} === '2,0'`, 'and ours again');
    // The sidebar that floats gets a new ring each time, without a chat: it shows the open one. Elsewhere such a ring stays as it is.
    await ev(`window.at='/epitaxy/local_1',document.body.insertAdjacentHTML('beforeend','<div class=dframe-root data-collapsed data-hovering><aside class=dframe-sidebar style="position:fixed;left:0;bottom:0">'+ring.outerHTML.replace('id="ring"','id=float')+'</aside></div>'+ring.outerHTML.replace('id="ring"','id=lone')),document.querySelectorAll('#float .vl-ring,#lone .vl-ring').forEach(e=>e.remove()),0`);
    await until(`document.querySelector('#float .vl-ring')?.dataset.left === '3'`, 'a blossom on the ring of the floating sidebar'); assert.equal(await ev(`!!document.querySelector('#lone .vl-ring')`), false);
    await page.click('#float'); await until(`/^Claudethis chat/.test((document.querySelector('.vl-box')||{innerText:''}).innerText)`, 'with its popup'); assert.equal(await ev(`document.querySelector('.vl-box').hasAttribute('data-peek-owner')`), true);
    await ev(`document.querySelector('.dframe-root').removeAttribute('data-hovering'),0`); await until(`!document.querySelector('.vl-box')`, 'the popup goes with the floating sidebar');
    await ev(`document.querySelector('.dframe-root').remove(),lone.remove(),0`); await until(`${ring} === '2,0'`, 'which goes with it'); await page.over('#ctx');
    // Old numbers say so.
    await ev(`(()=>{const now=Date.now;Date.now=()=>now()+12*60000;window.__now=now})()`); await page.over('#ctx'); await page.over('#ring'); await nap(500);
    assert.match(await ev(`document.querySelector('.vl-tip').innerText`), /Last heard 12 min ago/); await ev(`Date.now=__now,0`); await page.over('#ctx');

    await ev(`document.body.className='day',0`); await page.click('#ring'); await nap(4200); await page.shot('open-light');
    // Opened again soon after: the branch is just there, and nothing falls a second time.
    await page.click('#ring'); await nap(200); await page.click('#ring'); let again = 0; for (let i = 0; i < 45; i++) { again += await ev(below); await nap(50); } assert.equal(again, 0, 'nothing falls again');
    say('local_3', info(.9, .1)); await until(`/Work\\n10%/.test(document.querySelector('.vl-box').innerText)`, 'a number that comes late'); for (let i = 0; i < 65; i++) { again += await ev(below); await nap(50); } assert.equal(again, 0, 'not for a late number either');
    const later = `(()=>{const now=performance.now;performance.now=()=>now.call(performance)+6*60000;window.__later=now})()`;
    await page.click('#ring'); await nap(200); await ev(later); await page.click('#ring'); most = 0; for (let i = 0; i < 80 && most <= 20; i++) { most = await ev(below); await nap(50); } await ev(`delete performance.now,0`);
    assert.ok(most > 20, 'it plays again after a while');
    await page.click('.vl-foot button'); await nap(200); assert.equal(await ev('theirs'), 1, "Claude's own popup is one press away"); assert.equal(await ev(`!!document.querySelector('.vl-box')`), false);
    await page.click('#ring'); await nap(100); await ev(`document.body.click(),0`); await nap(250); assert.equal(await ev(`!!document.querySelector('.vl-box')`), false, 'a press beside it');
    // Fast presses leave nothing behind.
    for (let i = 0; i < 6; i++) await ev(`ring.click(),0`); await nap(300); assert.equal(await ev(`document.querySelectorAll('.vl-box').length`), 0);

    plugin.stop(); await nap(150);
    assert.equal(await ev(`document.querySelectorAll('.vl-ring,.vl-on,.vl-pop').length + (window.__VenclaveLimits ? 1 : 0)`), 0); assert.equal(app.listenerCount('event'), 0);
    await page.click('#ring'); assert.equal(await ev('theirs'), 2, 'the original works again');
    // A ring without its drawing is told. No usage ring, or a button of that name that opens nothing, is no fault.
    logs.length = 0; await ev(`ring.remove(),document.body.insertAdjacentHTML('beforeend','<button aria-label="Usage: settings">u</button>'),0`); plugin.start(ctx);
    const look = async js => { await ev(`${js};document.body.append(document.createElement('i'));0`); await nap(1400); return logs.filter(l => /is missing/.test(l)); };
    assert.deepEqual(await look('0'), [], 'no usage ring');
    const told = await look(`document.body.insertAdjacentHTML('beforeend','<button aria-haspopup=dialog aria-label="Usage: 5%"><svg><circle data-new-arc r=6></circle></svg></button>')`);
    assert.equal(told.length, 1, told.join()); assert.match(told[0], /"the usage ring" is missing in the page\. Without it: the limits blossom/);
    plugin.stop(); await nap(100);
    console.log('limitstest ok');
  } finally { plugin.stop(); [router.sources, router.connected, limits.reader] = was; await page.close(); fs.rmSync(home, { recursive: true, force: true }); }
})().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
