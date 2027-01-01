// The SmoothSidebar plugin in a page that hides its sidebar with the rules Claude has for it.
//   node sidebartest.js [folder for pictures]
const path = require('path'), assert = require('assert');
const edge = require('./edge');
const shots = process.argv[2], DIR = path.join(__dirname, '../plugins/SmoothSidebar');
const html = `<!doctype html><meta charset=utf8><style>
  :root{--df-web-sidebar-bg:rgb(12,10,18);--df-peek-width:300px}body{margin:0;background:#1a1722;color:#eee;font:14px system-ui}
  .dframe-root{position:relative;height:100vh;overflow:hidden}
  .dframe-content{position:absolute;inset:0}.dframe-content-inner{box-sizing:border-box;height:100%;padding-inline-start:300px}
  .dframe-sidebar{position:absolute;left:0;top:0;bottom:0;width:300px;padding-top:44px;box-sizing:border-box;display:flex;background:rgb(12,10,18);z-index:2}
  .dframe-sidebar-body{width:300px}.text{width:300px;margin:80px auto}
  [data-collapsed] .dframe-content-inner{padding-inline-start:0}
  [data-collapsed] .dframe-sidebar{width:auto;left:8px;top:44px;bottom:auto;padding:0;background:none}
  [data-collapsed] .dframe-sidebar-body{position:absolute;left:-8px;top:0;height:500px;opacity:0;transform:translateX(-4px);background:rgb(35,31,47)}
  .dframe-nav-scroll{background:rgb(12,10,18)}[data-collapsed] .dframe-nav-scroll{background:rgb(35,31,47)}
  [data-collapsed] .df-nav-scroll-box{clip-path:inset(50%)}
  [data-collapsed][data-hovering] .dframe-sidebar-body{opacity:1}
  .dframe-chrome-peek-band{display:none}[data-collapsed] .dframe-chrome-peek-band{display:block;position:absolute;left:0;top:0;width:300px;height:44px;background:rgb(35,31,47);opacity:0}
  [data-collapsed][data-hovering] .dframe-chrome-peek-band{opacity:1}
  .dframe-chrome-bar{position:absolute;left:0;top:0;right:0;height:44px;z-index:3}.lead{position:relative;display:flex;width:300px;height:44px}[data-collapsed] .lead{width:max-content}
  [data-chrome-history]{width:100px}[data-chrome-switcher]{margin-left:auto;display:flex}.df-app-switch{width:80px}
  [data-collapsed] [data-chrome-switcher]{position:absolute;top:0;bottom:0;left:100%;width:200px;justify-content:flex-end}
  [data-collapsed]:not([data-hovering]) [data-chrome-switcher]{opacity:0;visibility:hidden}
</style><div class=dframe-root data-wco><div class=dframe-content><div class=dframe-content-inner><div class=text>The chat stays readable while it moves.</div></div></div>
<aside class=dframe-sidebar><div class=dframe-sidebar-body><div class=df-nav-scroll-box><div class=dframe-nav-scroll>New<br>Inbox<br>Settled</div></div></div></aside><div class=dframe-chrome-bar><div class=lead><div data-chrome-history></div><div data-chrome-switcher><div style=display:contents><div class=df-app-switch>icons</div></div></div></div><div class=dframe-chrome-peek-band></div></div></div>`;

(async () => {
  const page = await edge(html, { width: 1000, height: 600, shots }), { ev, nap } = page, made = [];
  const wc = { isDestroyed: () => false, getURL: () => 'https://claude.ai/x', on: () => made.push(1), once: () => made.push(1), removeListener: () => made.pop(), executeJavaScript: c => ev(c.replaceAll('SURE = 5000', 'SURE = 700')) };
  const logs = [], ctx = { pluginDir: DIR, venclave: { setting: async () => false }, log: t => logs.push(t), electron: { app: { on() {}, removeListener() {} }, webContents: { getAllWebContents: () => [wc] } } };
  const plugin = require(DIR);
  // Where the visible edge of the sidebar and the chat's room are, at a part of the way.
  const at = part => ev(`(()=>{document.getAnimations().forEach(a=>{a.pause();a.currentTime=240*${part}});const b=document.querySelector('.dframe-sidebar-body'),s=getComputedStyle(b);
    return {edge:Math.round(b.getBoundingClientRect().right),top:Math.round(b.getBoundingClientRect().top),room:Math.round(parseFloat(getComputedStyle(document.querySelector('.dframe-content-inner')).paddingLeft)),seen:s.opacity,color:s.backgroundColor+' '+getComputedStyle(document.querySelector('.dframe-nav-scroll')).backgroundColor,list:getComputedStyle(document.querySelector('.df-nav-scroll-box')).clipPath,n:document.getAnimations().length}})()`);
  // The far end of the icons, where they begin to be seen, and whether they are.
  const icons = part => ev(`(()=>{document.getAnimations().forEach(a=>{a.pause();a.currentTime=240*${part}});const b=document.querySelector('[data-chrome-switcher]'),s=getComputedStyle(b),c=/inset\\(([^)]*)\\)/.exec(s.clipPath);
    return [Math.round(b.querySelector('.df-app-switch').getBoundingClientRect().right),c?Math.round(b.getBoundingClientRect().left+parseFloat(c[1].split(' ')[3]??c[1].split(' ')[1])):null,s.visibility+s.opacity]})()`);
  const hide = on => ev(`(async()=>{document.querySelector('.dframe-root').toggleAttribute('data-collapsed',${on});await 0})()`);
  const end = () => ev(`(async()=>{document.getAnimations().forEach(a=>a.finish());await new Promise(r=>setTimeout(r,50))})()`);
  try {
    plugin.start(ctx); await nap(50);
    await hide(true);
    const start = await at(0), mid = await at(0.5), last = await at(0.999);
    assert.deepEqual(start, { edge: 300, top: 44, room: 300, seen: '1', color: 'rgb(12, 10, 18) rgb(12, 10, 18)', list: 'none', n: 3 }, 'it begins where it was, in its colour');
    // The clip and the colour of the list, animated together, end the page in the Chromium of Claude 20.
    assert.equal(await ev(`document.getAnimations().filter(a=>a.effect.target.matches('.dframe-nav-scroll,.df-nav-scroll-box')||a.effect.getKeyframes().some(k=>'backgroundColor' in k)).length`), 0, 'the list is not animated');
    assert(mid.edge > 10 && mid.edge < 290 && Math.abs(mid.edge - mid.room) <= 1, 'the chat follows its edge: ' + JSON.stringify(mid));
    assert(last.edge <= 1 && last.room <= 1);
    assert.deepEqual(await icons(0.5), [mid.edge, 100, 'visible1'], 'its icons leave with it, behind the ones that stay');
    await at(0.4); await page.shot('sidebar-half');
    // Again in the middle: on from there, not from an end.
    const here = await at(0.4); await hide(false);
    const back = await at(0);
    assert(Math.abs(back.room - here.room) <= 1 && Math.abs(back.edge - here.edge) <= 1, JSON.stringify([here, back]));
    assert.equal((await at(0.999)).edge, 300); const way = await at(0.3); assert.deepEqual(await icons(0.3), [way.edge, 100, 'visible1'], 'and come with it');
    await end();
    assert.deepEqual(await at(0), { edge: 300, top: 44, room: 300, seen: '1', color: 'rgba(0, 0, 0, 0) rgb(12, 10, 18)', list: 'none', n: 0 }, 'nothing is left of it');
    // The one that is shown at the edge is Claude's.
    const hover = on => ev(`(async()=>{const r=document.querySelector('.dframe-root');for(const a of ['data-hovering','data-peeked'])r.toggleAttribute(a,${on});await 0})()`);
    await hide(true); const half = await at(0.4); await hover(true);
    const shown = await at(0.4);
    assert.equal(shown.room, half.room, 'the chat goes on without a jump');
    await end(); assert.equal((await at(0)).n, 0);
    // It slides in and out, and looks like the open one.
    await hover(false); await end(); await ev(`document.querySelector('.dframe-root').toggleAttribute('data-peeked',true)`); await hover(true);
    const first = await at(0.02), inside = await at(0.4), there = await at(0.999);
    assert(first.edge < 60 && inside.edge > first.edge && inside.edge < 300 && there.edge >= 299, 'it slides in: ' + JSON.stringify([first, inside, there]));
    assert.deepEqual([there.seen, there.color], ['1', 'rgb(12, 10, 18) rgb(12, 10, 18)']);
    assert.deepEqual(await icons(0.4), [inside.edge, 100, 'visible1'], 'the icons slide in it'); assert.equal((await icons(0.999))[0], there.edge);
    // Its part in the title bar has the same colour and goes along.
    const band = part => ev(`(()=>{document.getAnimations().forEach(a=>{a.pause();a.currentTime=240*${part}});const b=document.querySelector('.dframe-chrome-peek-band'),s=getComputedStyle(b);return [Math.round(b.getBoundingClientRect().right),s.backgroundColor,s.opacity]})()`);
    assert.deepEqual(await band(0.4), [inside.edge, 'rgb(12, 10, 18)', '1']); assert.deepEqual(await band(0.999), [there.edge, 'rgb(12, 10, 18)', '1']); await end();
    await ev(`document.querySelector('.dframe-root').removeAttribute('data-hovering')`); const out = await at(0.4);
    assert(out.edge > 0 && out.edge < 300 && out.seen === '1', 'and out: ' + JSON.stringify(out)); assert.deepEqual(await icons(0.4), [out.edge, 100, 'visible1']); await end(); await hover(true); await end();
    await ev(`(async()=>{const r=document.querySelector('.dframe-root');for(const a of ['data-hovering','data-peeked','data-collapsed'])r.removeAttribute(a);await 0})()`);
    assert.equal((await at(0)).edge, 300, 'it was in sight already, only the chat moves'); await end();
    // For those who want no motion, and after the plugin is off, it is as before.
    await ev(`document.documentElement.dataset.reduceMotion='true'`); await hide(true); assert.equal((await at(0)).n, 0);
    await ev(`delete document.documentElement.dataset.reduceMotion`); await hide(false); await at(0.5);
    plugin.stop(); await nap(50);
    assert.equal((await at(0)).n, 0); await hide(true); assert.equal((await at(0)).n, 0);
    assert.equal(made.length, 0);
    // A missing sidebar is told once. A page without Claude's list of chats, or a small window's sheet, is no fault.
    plugin.start(ctx); await nap(50);
    const look = async js => { await ev(`${js};document.body.append(document.createElement('i'));0`); await nap(1400); return logs.filter(l => /is missing/.test(l)); };
    const root = `document.querySelector('.dframe-root')`;
    assert.deepEqual(await look(`document.querySelector('.dframe-nav-scroll').innerHTML='<div data-recents-list></div>'`), [], 'all there');
    assert.deepEqual(await look(`${root}.setAttribute('data-phone-sheet','');document.querySelector('.dframe-sidebar-body').className='renamed'`), [], 'a small window');
    assert.deepEqual(await look(`document.querySelector('[data-recents-list]').removeAttribute('data-recents-list');${root}.removeAttribute('data-phone-sheet')`), [], 'nothing shows that it should be there');
    const told = await look(`document.querySelector('.dframe-nav-scroll>div').setAttribute('data-recents-list','')`);
    assert.equal(told.length, 1, told.join()); assert.match(told[0], /"the sidebar" is missing in the page\. Without it: the sliding sidebar/);
    plugin.stop(); await nap(50);
    console.log('sidebar ok');
    return 0;
  } catch (e) { console.log(e.stack); return 1; } finally { plugin.stop(); await page.close(); }
})().then(code => process.exit(code));
