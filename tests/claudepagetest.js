// What finds Claude's title bars, with the real ReloadChat and ToThisPC in a page like Claude's: node claudepagetest.js
const fs = require('fs'), path = require('path'), assert = require('assert/strict');
const edge = require('./edge');
const CORE = path.join(__dirname, '../plugins/_core'), queue = require(CORE + '/Notices/queue');
const host = globalThis.__claudePlugins = { dir: path.join(CORE, '..'), entries: new Map() };

const pane = n => `<div class=dframe-pane id=pane${n}><div class=epitaxy-titlebar><div id=bar${n} class=epitaxy-titlebar-end></div></div><div class=talk></div><div class=epitaxy-prompt data-session-id=x><p>box</p></div></div>`;
const html = `<!doctype html><meta charset=utf8><style>.epitaxy-titlebar>div{display:flex;gap:4px}button{width:28px;height:28px}</style><main>${pane(1)}${pane(2)}</main><script>
  const wait=window.setTimeout.bind(window),Watch=MutationObserver; window.slow=[]; window.errors=[]; onerror=m=>{errors.push(m)}; onunhandledrejection=e=>errors.push(String(e.reason));
  const timed=f=>(...a)=>{const t=performance.now();try{return f(...a)}finally{slow.push(performance.now()-t)}};
  window.setTimeout=(f,ms,...a)=>wait(timed(f),ms,...a); window.MutationObserver=class extends Watch{constructor(f){super(timed(f))}};
  const SHARE='<button data-cds=Button data-cds-icon-only aria-label=Share data-titlebar-share-slot><span data-cds=Icon>s</span></button>';
  function fiber(el,id){const top={stateNode:{}},a={memoizedProps:{sessionRef:{id}},return:top},own={memoizedProps:{},return:a};top.child=a;a.child=own;top.stateNode.current=top;el['__reactFiber$x']=own}
  function show(n,id){const p=document.querySelector('#pane'+n);fiber(p.querySelector('#bar'+n),id);fiber(p.querySelector('.epitaxy-prompt'),id)}
  function build(n,id,cls='epitaxy-titlebar-end'){const old=document.querySelector('#bar'+n),b=document.createElement('div');b.id='bar'+n;b.className=cls;b.innerHTML=SHARE;old.replaceWith(b);show(n,id)}
  build(1,'local_1');build(2,'session_2');
</script>`;

(async () => {
  const page = await edge(html, { width: 700, height: 500 }), { ev, nap } = page, logs = [], sent = [];
  const wc = { isDestroyed: () => false, getURL: () => 'https://claude.ai/x', on: (e, f) => { if (e === 'dom-ready') wc.ready = f; }, once() {}, removeListener() {}, executeJavaScript: c => (sent.push(c), ev(c.replaceAll('SURE = 5000', 'SURE = 700'))) };
  const ctx = name => ({ pluginDir: path.join(__dirname, '../plugins', name), modules: {}, log: t => logs.push(t), venclave: { get: async () => {} }, electron: { app: { getVersion: () => '9.9.9', getPath: () => '', on() {}, removeListener() {} }, webContents: { getAllWebContents: () => [wc] }, dialog: {}, shell: {}, BrowserWindow: {} } });
  const plugins = Object.fromEntries(['ReloadChat', 'ToThisPC'].map(n => [n, require('../plugins/' + n)])), on = n => plugins[n].start(ctx(n)), off = n => plugins[n].stop();
  const there = () => ev(`[1,2].map(n=>document.querySelectorAll('#bar'+n+' [data-ven-reload]').length+''+document.querySelectorAll('#bar'+n+' [data-venclave-pc]').length).join()`);
  const is = async (want, why) => { for (let i = 0; i < 30; i++) { if (await there() === want) return; await nap(50); } assert.equal(await there(), want, why); };
  const missing = () => logs.filter(l => /is missing/.test(l)), notices = () => queue.visible().filter(n => n.slot === 'claude');
  const find = fs.readFileSync(CORE + '/Claude/find.js', 'utf8');
  try {
    // Two panes with different chats; twice in a row; one off; a chat switched in place; a plugin started again.
    on('ReloadChat'); on('ToThisPC'); await is('10,01', 'split view');
    wc.ready(); wc.ready(); await nap(400); await is('10,01', 'the same page made ready again');
    off('ToThisPC'); await is('10,00'); assert.equal(await ev('!!window.__VenclaveClaude'), true, 'the other still needs it');
    on('ToThisPC'); await is('10,01'); off('ReloadChat'); on('ReloadChat'); await is('10,01');
    await ev(`show(1,'session_9');show(2,'local_9')`); await is('01,10', 'switched'); await ev(`show(1,'local_1');show(2,'session_2')`); await is('10,01');
    // Claude builds its bar again, and it comes late.
    await ev(`build(1,'local_1')`); await nap(400); assert.equal(await there(), '10,01', 'at once, not with the next second');
    await ev(`document.querySelector('#bar1').innerHTML=SHARE`); await is('10,01', 'only its buttons');
    // A chat not begun yet has no title bar buttons: nothing is missing.
    await ev(`document.querySelectorAll('.epitaxy-prompt').forEach(p=>{p.dataset.sessionId='new';delete p['__reactFiber$x']});document.querySelectorAll('[id^=bar]').forEach(b=>{b.className='none';b.innerHTML=''})`);
    await nap(1200); assert.deepEqual(missing(), [], 'a new chat');
    await ev(`document.querySelectorAll('.epitaxy-prompt').forEach(p=>{p.dataset.sessionId='x'});build(1,'local_1');build(2,'session_2')`); await is('10,01');
    // The host refused the notices: only the log, and nothing of theirs is loaded.
    const report = require(CORE + '/Claude/report'), one = [{ point: 'refused', without: 'x', page: 'p', tell: true }], calm = queue.show;
    queue.show = () => { throw new Error('loaded'); }; await report.listen(ctx('ReloadChat'), async () => one.shift()); queue.show = calm;
    assert.match(logs.join(), /"refused" is missing/); assert.doesNotMatch(logs.join(), /loaded/); host.entries.set('Notices', { started: true });
    // Only a point that is sure says so to the person; every other one is in the log alone.
    const unsure = [{ point: 'not sure', without: 'y', page: 'p' }]; await report.listen(ctx('ReloadChat'), async () => unsure.shift());
    assert.match(logs.join(), /"not sure" is missing/); assert.equal(notices().length, 0, 'only the log');
    // The old way is gone and the second one works.
    await ev(`build(1,'local_1','renamed');build(2,'session_2','renamed')`); await is('10,01', 'the second way'); await nap(1000); assert.deepEqual(missing().filter(l => /bar buttons/.test(l)), []);
    // Both are gone: told once, the points beside it work on, and it is found again later.
    logs.length = 0; await ev(`window.hits=0;${find}\nwindow.other=watchPoints([{name:'other',ways:['#later'],right:()=>true}],()=>{hits++});0`);
    await ev(`SHARE_=SHARE.replace('data-titlebar-share-slot','');for(const n of [1,2]){build(n,n===1?'local_1':'session_2','renamed');document.querySelector('#bar'+n).innerHTML=SHARE_}`);
    await nap(400); assert.deepEqual(missing(), [], 'not before it is sure');
    await nap(1200); assert.equal(missing().length, 1, missing().join('\n')); assert.match(missing()[0], /Claude 9\.9\.9: "the title bar buttons" is missing in the page\. Without it: the Bots, Reload/);
    assert.equal(notices().length, 1); console.log('notice: ' + notices()[0].title + ' | ' + notices()[0].text);
    await ev(`document.body.insertAdjacentHTML('beforeend','<i id=later></i>')`); await nap(400); assert.equal(await ev('hits'), 1);
    off('ToThisPC'); on('ToThisPC'); await nap(1500); assert.equal(missing().length, 1, 'once for each page');
    await ev(`build(1,'local_1');build(2,'session_2')`); await is('10,01', 'found again');
    // No chat open: nothing is missing. Two different ones, a way or a check that throws: not found, and nobody else is hurt.
    const got = p => ev(`(()=>{${find}\nreturn findAll(${p}).length})()`);
    assert.equal(await got(`{ways:['button'],right:()=>true}`), 0); assert.equal(await got(`{ways:['button'],right:()=>true,many:true}`) > 1, true);
    assert.equal(await got(`{ways:[()=>{throw 1},'((','#bar1'],right:()=>true}`), 1); assert.equal(await got(`{ways:['#bar1'],right:()=>{throw 1}}`), 0);
    const told = missing().length; await ev(`window.calm=watchPoints([{name:'calm',when:'#nowhere',ways:['#no'],right:()=>true}]);0`); await nap(1100); assert.equal(missing().length, told);
    // An answer that streams into a page as big as a long chat.
    await ev(`document.querySelector('.talk').innerHTML='<div class=a><p><span>word</span></p></div>'.repeat(8000);0`); await nap(600);
    const busy = async how => {
      const time = await ev(`(async()=>{slow.length=0;const t=document.querySelector('.talk');for(let i=0;i<300;i++){const s=document.createElement('span');s.textContent='word '+i;t.append(s);await new Promise(r=>wait(r,8))}return {elements:document.querySelectorAll('*').length,runs:slow.length,most:Math.max(...slow),all:slow.reduce((x,y)=>x+y,0)}})()`);
      console.log(`busy page, ${how}: ${time.elements} elements, 300 changes, ${time.runs} runs, longest ${time.most.toFixed(2)} ms, on average ${(time.all / 300).toFixed(3)} ms a change`); assert(time.runs > 300 && time.most < 5, 'too slow');
    };
    await busy('all found');
    await ev(`for(const n of [1,2])document.querySelector('#bar'+n).className='renamed',document.querySelector('#bar'+n+' [data-titlebar-share-slot]').remove()`); await busy('title bar missing');
    await ev(`build(1,'local_1');build(2,'session_2')`); await is('10,01');
    // Nothing changes: nothing is looked for. The last one takes the finder along.
    await nap(400); await ev('slow.length=0'); await nap(1300); assert.equal(await ev('slow.length'), 0, 'no polling');
    await ev('other();calm();0'); off('ReloadChat'); assert.equal(await ev('!!window.__VenclaveClaude'), true); off('ToThisPC'); await is('00,00'); assert.equal(await ev('typeof window.__VenclaveClaude'), 'undefined');
    assert.equal(await ev('window.__VenclaveOwner'), undefined); assert.equal(sent.some(c => c.includes(JSON.stringify(ctx('ReloadChat').pluginDir))), false, 'the path stays out of the page');
    assert.deepEqual(await ev('errors'), []); console.log('claude page ok');
  } finally { await page.close(); }
})().catch(e => { console.log(e.stack.slice(0, 1500)); process.exit(1); });
