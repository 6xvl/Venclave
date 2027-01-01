// The SmoothSidebar plugin's Search, New and bottom row in a page with the sidebar's parts as Claude names them: node tidysidebartest.js [folder for pictures]
const path = require('path'), assert = require('assert/strict'), edge = require('./edge');
const DIR = path.join(__dirname, '../plugins/SmoothSidebar');
const row = (attr, text) => `<ul><li><button data-row-main-button ${attr}><span class=sb-row-title><span data-row-label>${text}<kbd data-cds=Shortcut>Ctrl</kbd></span><i>+</i></span></button></li></ul>`;
const foot = '<div class=df-footer-row><div style=flex:1><button data-testid=user-menu-button>6ix<i class=df-user-menu-caret>v</i></button></div><button id=ring aria-haspopup=dialog>98%</button></div>';
const html = `<!doctype html><meta charset=utf8><style>body{margin:0;background:#111;color:#eee;font:14px system-ui}ul{margin:0;padding:0;list-style:none}.dframe-sidebar{width:288px}.sb-row-title{display:flex}.df-footer-row{display:flex;gap:8px;padding:8px}</style>
<div class=dframe-root><div class=dframe-chrome-bar><button data-app-menu-trigger>menu</button><button id=toggle>side</button><span data-chrome-history>back</span><span data-chrome-switcher><a data-mode=cowork>Home</a><a data-mode=code data-checked>Code</a></span></div>
<aside class=dframe-sidebar><div class=dframe-sidebar-body><nav class=dframe-nav-scroll><div id=top><div>${row('data-new-row=page', 'New')}</div>${row('data-action=search', 'Search')}<div aria-hidden=true style=height:4px></div></div>
<div data-testid=nav-pin-rows>${row('data-nav-item=customize', 'Plugins')}<ul><li data-plugins-v2=1>Venclave CC</li></ul>${row('data-nav-item=more', 'More')}</div><div data-recents-list>chats</div></nav><div id=tray>${foot}</div></div></aside></div>`;

(async () => {
  const page = await edge(html, { width: 700, height: 400, shots: process.argv[2] }), { ev, nap } = page;
  const wc = { isDestroyed: () => false, getURL: () => 'https://claude.ai/x', on() {}, once() {}, removeListener() {}, executeJavaScript: c => ev(c.replaceAll('SURE = 5000', 'SURE = 700')) };
  let on = true;
  const ctx = { pluginDir: DIR, log() {}, venclave: { setting: async () => on }, electron: { app: { on() {}, removeListener() {} }, webContents: { getAllWebContents: () => [wc] } } }, plugin = require(DIR);
  // Which of these can be seen: menu, back, toggle, Plugins, Venclave's row, Search, New, account, caret, ring, own buttons.
  const seen = () => ev(`['[data-app-menu-trigger]','[data-chrome-history]','#toggle','[data-nav-item]','[data-plugins-v2]','[data-action=search]','[data-new-row]','[data-testid=user-menu-button]','.df-user-menu-caret','#ring','[data-ven-seats]'].map(s=>{const e=document.querySelector(s);return e&&e.getClientRects().length?1:0}).join('')`);
  const AS_MADE = '11111111110', TIDY = '00100111011', HOME = '00110111011', x = s => ev(`document.querySelector('${s}').getBoundingClientRect().x`);
  try {
    await ev('window.opened=0;window.__ClaudePluginsV2={open(){opened++}};0');
    assert.equal(await seen(), AS_MADE);
    plugin.start(ctx); await nap(400);
    assert.equal(await seen(), TIDY); await page.shot('tidy');
    const order = []; for (const s of ['[data-action=search]', '[data-new-row]']) order.push(await x(s)); assert(order[0] < order[1], 'New stands after Search');
    const low = []; for (const s of ['[data-testid=user-menu-button]', '#ring', '[data-ven-seats] [aria-label="Venclave CC"]', '[data-ven-seats] [aria-label=Settings]']) low.push(await x(s)); assert.deepEqual(low, [...low].sort((a, b) => a - b), 'account, usage, Venclave, settings');
    // Without Claude's usage ours stands there, once Limits has drawn on it.
    const usage = () => ev(`[...document.querySelectorAll('#ring,[data-ven-usage]')].filter(e=>e.getClientRects().length).map(e=>e.id||'ours').join()`);
    await ev(`document.querySelector('[data-ven-usage]').classList.add('vl-on');0`); assert.equal(await usage(), 'ring', 'never two');
    await ev(`window.spare=ring;ring.remove();0`); assert.equal(await usage(), 'ours'); assert(await x('[data-ven-usage]') < await x('[data-ven-seats] [aria-label="Venclave CC"]'));
    await ev(`document.querySelector('[data-ven-usage]').classList.remove('vl-on');0`); assert.equal(await usage(), '', 'not without Limits');
    await ev(`document.querySelector('.df-footer-row').insertBefore(spare,document.querySelector('[data-ven-seats]'));0`); assert.equal(await usage(), 'ring');
    await page.click('[data-ven-seats] [aria-label="Venclave CC"]'); assert.equal(await ev('opened'), 1);
    await page.click('[data-ven-seats] [aria-label=Settings]'); assert.equal(await ev('location.hash'), '#settings/general');

    // Home keeps the way to the projects.
    const mode = code => ev(`(()=>{const [h,c]=document.querySelectorAll('[data-mode]');c.toggleAttribute('data-checked',${code});h.append('');document.querySelector('[data-recents-list]').append(document.createElement('p'))})()`);
    await mode(false); await nap(400); assert.equal(await seen(), HOME);
    await mode(true); await nap(400); assert.equal(await seen(), TIDY);

    // Claude builds the bottom anew.
    await ev(`document.querySelector('#tray').innerHTML=${JSON.stringify(foot)};0`); await nap(400); assert.equal(await seen(), TIDY); assert.equal(await ev(`document.querySelectorAll('[data-ven-seats]').length`), 1);
    plugin.stop(); await nap(50); assert.equal(await seen(), AS_MADE); assert.equal(await ev(`document.querySelectorAll('[data-ven-top],[data-ven-tidy]').length`), 0);

    // After an update without the place at the bottom, nothing may be hidden. Also when it goes away later.
    const lose = () => ev(`document.querySelector('.df-footer-row').className='other';document.querySelector('#tray').append(document.createElement('i'));0`);
    await lose(); plugin.start(ctx); await nap(400); assert.equal(await seen(), AS_MADE);
    await ev(`document.querySelector('.other').className='df-footer-row';document.querySelector('#tray').append('');0`); await nap(50);
    await ev(`document.querySelector('#tray').append(document.createElement('i'));0`); await nap(400); assert.equal(await seen(), TIDY);
    await lose(); await nap(400); assert.equal((await seen()).slice(0, 10), AS_MADE.slice(0, 10));
    plugin.stop();

    // Its switch.
    await ev(`document.querySelector('.other').className='df-footer-row';0`); on = false; plugin.start(ctx); await nap(400); assert.equal(await seen(), AS_MADE);
    plugin.stop(); on = true; plugin.start(ctx); plugin.stop(); await nap(200); assert.equal(await seen(), AS_MADE, 'stopped while it starts');
    console.log('tidy sidebar ok');
  } finally { await page.close(); }
})().catch(e => { console.error(e); process.exit(1); });
