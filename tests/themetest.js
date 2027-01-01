// The Themes plugin and its tab in Edge without a window: real plugin, real files, a real mouse.
//   node themetest.js [folder with Claude's own .css files] [folder for pictures]
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert'), { spawn } = require('child_process');
const [, , cssDir, shots] = process.argv;
const P = path.join(__dirname, '../plugins/PluginsV2/'), T = path.join(__dirname, '../plugins/_core/Themes');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'venclave-themes-'));
const core = path.join(home, 'core'), fixture = path.join(core, 'Themes');
fs.mkdirSync(path.join(fixture, 'themes'), { recursive: true });
fs.copyFileSync(path.join(T, '../icons.js'), path.join(core, 'icons.js'));
fs.copyFileSync(path.join(T, 'page.js'), path.join(fixture, 'page.js'));
for (const f of ['find.js', 'Page/answers.js']) fs.cpSync(path.join(T, '../Claude', f), path.join(core, 'Claude', f));
const regular = ['ember', 'grove', 'midnight', 'nord', 'ocean'];
for (const id of ['claude', 'iris', ...regular]) {
  fs.copyFileSync(path.join(T, 'themes', id + '.json'), path.join(fixture, 'themes', id + '.json'));
}
const base = JSON.parse(fs.readFileSync(path.join(fixture, 'themes', 'grove.json'), 'utf8').replace(/^\uFEFF/, ''));
for (const id of ['heaven', 'halo', 'blaze', 'sakura', ...Array.from({ length: 15 }, (_, i) => 'extra-' + i)]) {
  fs.writeFileSync(path.join(fixture, 'themes', id + '.json'), JSON.stringify({ ...base, name: id }));
}
let themes = require(T);
const settings = themes.settings;
// The host loads the files anew for every start, and makes a list of the settings.
function fresh() {
  for (const f of Object.keys(require.cache)) if (f.startsWith(path.resolve(T))) delete require.cache[f];
  themes = require(T);
  themes.settings = Object.entries(settings).map(([key, s]) => ({ key, ...s }));
}
const chosen = Object.fromEntries(Object.entries(settings).map(([k, s]) => [k, s.default]));
fresh();

const claude = (cssDir ? fs.readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => fs.readFileSync(path.join(cssDir, f), 'utf8')).join('\n')
  : `:root{--cds-gray-0:#fff;--cds-gray-20:#f5f5f5;--cds-gray-50:#efefef;--cds-gray-830:#1f1f1f;--cds-gray-850:#191919;--cds-gray-900:#0b0b0b;--cds-blue-450:#257de0;--cds-font-sans:system-ui;--cds-font-mono:monospace;--cds-font-size-prose:.9375rem;--cds-font-size-code:13px;--cds-fill-accent:var(--cds-blue-450);--cds-on-accent:#fff}
     :root{--transcript-measure:768px}[data-w=l]{--transcript-measure:1280px}
     .cds-root[data-mode=light]{--cds-surface-0:var(--cds-gray-20);--cds-surface-1:var(--cds-gray-0);--cds-surface-2:var(--cds-gray-0);--cds-surface-popover:#fff;--cds-text-primary:#000000e6;--cds-text-secondary:#0009}
     .cds-root[data-mode=dark]{--cds-surface-0:var(--cds-gray-900);--cds-surface-1:#191919;--cds-surface-2:#1f1f1f;--cds-surface-popover:#303030;--cds-text-primary:var(--cds-gray-50);--cds-text-secondary:#ffffff99}
     .dframe-sidebar{--df-web-sidebar-bg:var(--cds-surface-popover)}
     .bg-surface-popover{background-color:var(--cds-surface-popover)}`)
  // A colour that nobody has heard of, a red, and one inside a layer and a width.
  + '\n:root{--brand-new:#191919;--brand-red:#e5484d;--brand-hsl:0 0% 9.8%}\n:root{--x-mud:#d97757;--x-mud-deep:#ba5b3c;--x-fill-brand:var(--x-mud-deep);--x-fill-brand-hover:var(--x-mud);--x-fill-brand-off:var(--brand-red);--x-on-brand:#fff;--x-tint-orange:#d25f25}@layer later{@media (min-width:1px){.part{--deep:#1f1f1f}}}';
const ui = '(function(){' + ['../_core/Claude/Page/sidebar.js', '../_core/Claude/Page/messagebox.js', 'mark.js', 'themes.js', 'providers.js', 'ui.js'].map(f => fs.readFileSync(P + f, 'utf8')).join('\n') + '\n})();';
fs.writeFileSync(home + '/themes-tab.html', `<!doctype html><html class="cds-root" data-mode="dark"><meta charset=utf8><style id=claude>${claude}</style>
<body style="margin:0;background:var(--cds-surface-1);color:var(--cds-text-primary);font-family:var(--cds-font-sans)"><div class="dframe-root" data-variant=web data-collapsed style="display:flex;height:100vh"><div class="dframe-sidebar" style="position:static;width:230px;background:var(--df-web-sidebar-bg)"><button>Plugins</button></div><p class="part" style="padding:30px">Some text</p><div id=menu class="bg-surface-popover">Menu</div></div><script>${ui}</script>`);

const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', '--window-size=1200,960', '--user-data-dir=' + home + '/edge', 'file:///' + (home + '/themes-tab.html').replace(/\\/g, '/')]);
const nap = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let t;
  for (let i = 0; i < 50 && !t; i++) { await nap(200); try { const port = fs.readFileSync(home + '/edge/DevToolsActivePort', 'utf8').split('\n')[0]; t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(x => x.url.includes('themes-tab.html')); } catch (e) {} }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; });
  let id = 0; const waits = new Map();
  let trace;
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (waits.has(d.id)) { waits.get(d.id)(d); waits.delete(d.id); }
    if (trace && d.method === 'Tracing.dataCollected') trace.push(...d.params.value);
    if (trace && d.method === 'Tracing.tracingComplete') trace.done();
  };
  const send = (method, params) => new Promise(r => { waits.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async e => { const r = (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result; if (r.exceptionDetails) throw new Error(e.slice(0, 200) + ': ' + r.exceptionDetails.exception.description); return r.result.value; };
  const shot = async name => { if (shots) { await nap(250); fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from((await send('Page.captureScreenshot', {})).result.data, 'base64')); } };
  const click = async sel => {
    const p = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await nap(30);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: 1 });
    await nap(60);
  };
  // The app around the plugin: one page, and the settings.
  const failed = [];
  let ears = 0;
  const page = { isDestroyed: () => false, getURL: () => 'https://claude.ai/x', on() { ears++; }, once() { ears++; }, removeListener() { ears--; }, executeJavaScript: code => ev(code).catch(e => { failed.push(e); }) };
  const ctx = {
    pluginDir: fixture, userDir: home, venclave: { setting: async k => chosen[k] }, log: t => { console.log('LOG', t); process.exitCode = 1; },
    electron: { app: { on() {}, removeListener() {} }, webContents: { getAllWebContents: () => [page] } },
  };
  const show = async answered => {
    themes.stop(); assert.equal(ears, 0, 'nothing is left listening');
    fresh(); await themes.start(ctx); await nap(40);
    const plugin = { name: 'Themes', core: true, enabled: true, started: true, settings: themes.settings.map(s => ({ ...s, value: chosen[s.key] })) };
    await ev(`__ClaudePluginsV2.render(${JSON.stringify({ plugins: [plugin, { name: 'Alpha', enabled: true, started: true, settings: [{ key: 'kind', type: 'choice', label: 'Kind', options: ['one', 'two'], value: 'one' }] }], ...themes.status(), answered })})`);
    assert.deepEqual(failed, []);
  };
  const answer = async () => {
    let c, last;
    while ((c = await ev('__ClaudePluginsV2.poll()'))) {
      last = c;
      if (c.type === 'theme-save') chosen[c.mode] = themes.save(c.id, c.theme);
      if (c.type === 'setting') chosen[c.key] = c.value;
      if (c.type !== 'refresh') await show('Themes');
    }
    return last;
  };
  const colour = (v, at = 'document.body') => ev(`(()=>{const d=document.createElement('i');d.style.cssText='transition:none!important;color:${v.startsWith('--') ? `var(${v})` : v}';${at}.append(d);const c=getComputedStyle(d).color.match(/[\\d.]+/g).slice(0,3).map(x=>Math.round(+x).toString(16).padStart(2,'0')).join('');d.remove();return '#'+c})()`);
  const read = v => ev(`getComputedStyle(document.documentElement).getPropertyValue('${v}').trim()`);
  const choose = (key, value) => ev(`(()=>{const s=document.querySelector('[data-control=${key}]');s.value='${value}';s.dispatchEvent(new Event('change'))})()`).then(answer);
  const theme = name => themes.status().themes.find(x => x.id === name);

  for (let i = 0; i < 100 && !(await ev('!!window.__ClaudePluginsV2')); i++) await nap(100);
  const names = ['--cds-surface-0', '--cds-surface-1', '--cds-surface-2', '--cds-text-primary', '--brand-new'];
  const plain = await Promise.all(names.map(n => colour(n)));
  await show();
  for (let i = 0; i < 100 && !themes.status().fonts.length; i++) await nap(100);
  await ev('__ClaudePluginsV2.open()'); await show(); await answer();
  assert.equal(await ev(`document.querySelectorAll('.v-card').length`), 1, 'Themes has no card of its own');
  // The first opening, with the fonts of this PC, doesn't hold up the window.
  await ev(`window.__long=[];new PerformanceObserver(l=>l.getEntries().forEach(e=>__long.push(Math.round(e.duration)))).observe({type:'longtask'});0`);
  await click('.v-views button[value=themes]'); await answer();
  await nap(300); const long = await ev('__long'); console.log('longest pieces of work on opening:', long, 'ms'); assert(Math.max(0, ...long) < 150, 'the window stood still for ' + long + ' ms');
  assert.deepEqual(await Promise.all(names.map(n => colour(n))), plain, "Claude's own look is left alone");
  await shot('themes-claude');
  const ends = () => ev(`(()=>{const l=document.querySelector('.v-list');return [l.style.getPropertyValue('--v-above'),l.style.getPropertyValue('--v-below')].join()})()`);
  assert.equal(await ends(), '0px,44px', 'only what is cut off fades');

  const all = themes.status().themes;
  const featured = ['claude', 'heaven', 'halo', 'blaze', 'iris', 'sakura'];
  assert.deepEqual(all.filter(t => !t.more).map(t => t.id), featured);
  const extra = all.filter(t => t.more);
  assert.equal(extra.length, 20);
  assert.deepEqual(extra.map(t => t.name), extra.map(t => t.name).sort((a, b) => a.localeCompare(b)));
  const button = `document.querySelector('[data-control=more-themes]')`;
  const fold = `document.getElementById('venclave-more-themes')`;
  const cards = root => ev(`[...${root}.querySelectorAll('[data-theme-id]')].map(e=>e.dataset.themeId)`);
  const state = () => ev(`[${button}.textContent,${button}.getAttribute('aria-expanded'),${fold}.hidden]`);
  const press = async (key, windowsVirtualKeyCode) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode, ...(type === 'keyDown' && key === 'Enter' ? { text: '\r' } : {}) });
  };
  assert.deepEqual(await cards('document'), featured);
  assert.deepEqual(await state(), ['More themes (20)', 'false', true]);
  await ev(`${button}.focus();${button}.addEventListener('click',()=>performance.mark('fold-open'),{once:true,capture:true});0`);
  trace = [];
  const traced = new Promise(r => { trace.done = r; });
  assert(!(await send('Emulation.setCPUThrottlingRate', { rate: 6 })).error);
  assert(!(await send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing' })).error);
  await press('Enter', 13);
  await nap(350);
  await send('Tracing.end', {});
  await traced;
  await send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const mark = trace.find(e => e.name === 'fold-open');
  assert(mark, 'opening mark is in the trace');
  const tasks = trace.filter(e => e.name === 'RunTask' && e.pid === mark.pid && e.tid === mark.tid && e.dur && e.ts + e.dur >= mark.ts && e.ts < mark.ts + 260000);
  assert(tasks.length, 'renderer tasks are in the trace');
  console.log('Fold with 20 themes at 6x CPU: longest task', (Math.max(...tasks.map(e => e.dur)) / 1000).toFixed(2), 'ms');
  assert.deepEqual(await state(), ['Fewer themes', 'true', false]);
  assert.deepEqual(await cards(fold), extra.map(t => t.id));
  assert(await ev(`document.activeElement===${button}`));
  await press('Enter', 13);
  assert.deepEqual(await state(), ['More themes (20)', 'false', true]);
  assert(await ev(`document.activeElement===${button}`));
  await press('Tab', 9);
  assert.equal(await ev(`document.activeElement.dataset.control`), 'contrast');
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await ev(`${button}.focus();0`);
  await press('Enter', 13);
  assert(await ev(`matchMedia('(prefers-reduced-motion:reduce)').matches && !${fold}.getAnimations({subtree:true}).length`));
  await send('Emulation.setEmulatedMedia', { features: [] });

  await click('[data-control="dark grove"]');
  assert.equal(await ev(`document.querySelector('[data-control="dark grove"]').getAttribute('aria-checked')`), 'true', 'it shows at once');
  assert.deepEqual(await answer(), { type: 'setting', name: 'Themes', key: 'dark', value: 'grove' });
  assert.deepEqual(await state(), ['Fewer themes', 'true', false], 'redraw keeps the fold open');
  await ev(`${button}.click();0`);
  assert.deepEqual(await cards(`document.querySelector('[data-plugin=Themes] > .v-grid')`), [...featured, 'grove']);
  assert.deepEqual(await state(), ['More themes (19)', 'false', true]);
  await show();
  assert.deepEqual(await cards('document'), [...featured, 'grove']);
  await ev(`${button}.click();0`);
  const grove = theme('grove').dark;
  assert.deepEqual(await Promise.all(names.map(n => colour(n))), [grove.side, grove.back, grove.card, grove.text, grove.back]);
  assert.equal(await colour('--deep', `document.querySelector('.part')`), grove.card, 'inside a layer too');
  const sidebar = () => colour('--df-web-sidebar-bg', `document.querySelector('.dframe-sidebar')`);
  assert.equal(await sidebar(), grove.side, 'the sidebar that slides out');
  assert.equal(await colour('--brand-red'), '#e5484d', 'red stays red');
  // Claude's own colour is found by what its brand fill points to. A warning of the same orange is not.
  assert.equal(await colour('--x-fill-brand'), theme('grove').dark.accent);
  assert.notEqual(await colour('--x-mud'), '#d97757'); assert.equal(await colour('--x-mud'), await colour('--x-fill-brand-hover'));
  assert.equal(await colour('--x-tint-orange'), '#d25f25');
  // A picture that is orange inside, in a part that has Claude's colour.
  await ev(`document.body.insertAdjacentHTML('beforeend','<p id=dots style="width: 9px; color: var(--x-mud);"><i style="background-image: url(x.webp);"></i></p><p id=other style="background-color: var(--x-mud);"><i style="background-image: url(x.webp);"></i></p>')`);
  const ink = id => ev(`getComputedStyle(document.querySelector('#${id} i')).filter`);
  assert.equal(await ink('dots'), 'url("#ven-ink--x-mud")'); assert.equal(await ink('other'), 'none');
  assert.equal(await ev(`getComputedStyle(document.getElementById('ven-ink--x-mud').firstChild).floodColor===getComputedStyle(document.getElementById('dots')).color`), true);
  await ev(`document.getElementById('dots').remove();document.getElementById('other').remove()`);
  assert.equal(await colour('hsl(var(--brand-hsl))'), await colour('--brand-new'));
  await shot('themes-grove');

  // More styles arrive later, as when another part of Claude opens.
  await ev(`(()=>{const s=document.createElement('style');s.id='more';s.textContent=':root{--late:#191919}';document.head.append(s)})()`); await nap(150);
  assert.equal(await colour('--late'), grove.back);

  // Claude's own sizes, widths and fonts are what is offered.
  const offered = key => ev(`[...document.querySelectorAll('[data-control=${key}] option')].map(o=>o.value)`);
  assert.deepEqual((await offered('width')).filter(w => /px/.test(w)).length >= 2, true);
  assert((await offered('mono')).includes('Consolas') && !(await offered('mono')).includes('Arial') && (await offered('font')).includes('Arial'));
  assert.equal(await ev(`[...document.querySelectorAll('.v-pick')].every(p=>p.offsetWidth===p.firstChild.offsetWidth)`), true, 'the arrow is in its box');
  await choose('width', '1280px'); await choose('size', '17px'); await choose('monoSize', '14px'); await choose('glass', '70'); await choose('mono', 'Consolas');
  // A picture and a name at the start of an answer, not at a later part of it and not at the person's own message.
  await ev(`document.body.insertAdjacentHTML('beforeend','<div id=talk><div role=article><div data-epitaxy-entry=msg_1><div data-row-gap=own>a</div></div></div><div><div data-epitaxy-entry=msg_1><div data-row-gap=own>b</div></div></div><div role=article><div data-epitaxy-entry=u><div data-row-gap=none>c</div></div></div><div role=article><div data-epitaxy-entry=msg_ven_codex_1 style="--ven-who:&quot;Codex&quot;;--ven-mark:&quot;C&quot;"><div data-row-gap=own>d</div></div></div></div>')`);
  const faces = () => ev(`[...document.querySelectorAll('#talk [data-epitaxy-entry]')].map(e=>[getComputedStyle(e,'::before').content,getComputedStyle(e.firstChild,'::before').content].join())`);
  assert.deepEqual(await faces(), Array(4).fill('none,none'));
  await click('[data-control=faces]'); await answer();
  assert.deepEqual(await faces(), ['"C","Claude"', 'none,none', 'none,none', '"C","Codex"']);   // no logo to be found on this page
  await ev(`window.__VenclaveIcons={'claude logo':Promise.resolve('m19.6 66.5z')}`);
  await click('[data-control=wrap]'); await answer(); await nap(200);
  assert.equal((await faces())[0], '"","Claude"');
  // One layer holds the circle and the logo, white on a dark colour and black on a light one.
  const circle = () => ev(`(()=>{const e=document.querySelector('#talk [data-epitaxy-entry]'),b=getComputedStyle(e,'::before');return {after:getComputedStyle(e,'::after').content,ink:b.color,logo:decodeURIComponent(b.backgroundImage),at:b.backgroundPosition+' '+b.backgroundSize}})()`);
  let drawn = await circle();
  assert.equal(drawn.after, 'none');
  assert.match(drawn.logo, /svg.*fill="#fff".*66\.5z/); assert.equal(drawn.ink, 'rgb(255, 255, 255)');
  const look = accent => { const t = accent && { back: '#101010', side: '#101010', card: '#202020', text: '#eeeeee', dim: '#999999', accent }; return { dark: t, light: t, contrast: 100, font: '', mono: '', size: '', monoSize: '', width: '', glass: 100, wrap: false, faces: true }; };
  for (const [c, on] of [[null, '#fff'], ['#d97757', '#fff'], ['#9a78ea', '#fff'], ['#1f2430', '#fff'], ['#ffffff', '#000'], ['#ffd866', '#000'], ['#a6e3a1', '#000']]) {
    await ev(`__VenclaveThemes.apply(${JSON.stringify(look(c))})`); drawn = await circle();
    assert(drawn.logo.includes(`fill="${on}"`), c + ' has ' + drawn.logo.slice(0, 160)); assert.equal(drawn.ink, on === '#fff' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)', c);
  }
  // The last one was light. A plugin that gives only a white logo keeps its own there, and never gets Claude's.
  await ev(`document.querySelector('#talk [data-epitaxy-entry]').style.setProperty('--ven-logo','url("data:image/svg+xml,other")')`);
  assert.match((await circle()).logo, /^url\("data:image\/svg\+xml,other"\)/);
  await show();
  await ev(`document.getElementById('talk').remove()`);
  assert((await offered('mono')).length > 2 && (await offered('font')).includes('Arial'), 'the fonts are still there after a change');
  assert.deepEqual([await read('--transcript-measure'), await read('--cds-font-size-prose'), await read('--cds-font-size-code')], ['1280px', '17px', '14px']);
  assert.match(await read('--cds-font-mono'), /^"Consolas"/);
  assert.match(await ev(`getComputedStyle(document.getElementById('menu')).backgroundColor`), /0\.7\)$/);
  // The list that drops down is ours, opens with the mouse and is chosen from with it.
  await click('[data-control=mono]'); await nap(250); await shot('themes-menu');
  assert.equal(await ev(`document.querySelector('[data-control=mono]').matches(':open') && getComputedStyle(document.querySelector('[data-control=mono]')).appearance`), 'base-select');
  // Rows at its edges: whole ones are solid, and none shows with its text cut.
  const rows = () => ev(`(()=>{const o=[...document.querySelectorAll('[data-control=mono] option')],h=o[0].offsetHeight;
    const shown=o.map(x=>+getComputedStyle(x).opacity).filter(x=>x>0);
    return {all:o.length,shown:shown.length,solid:shown.filter(x=>x===1).length,first:+getComputedStyle(o[0]).opacity,last:+getComputedStyle(o.at(-1)).opacity,room:300/h}})()`);
  const middle = await rows();
  assert(middle.all > 10 && middle.shown <= middle.room && middle.solid >= middle.room - 2.5 && middle.first === 0, JSON.stringify(middle));
  for (const [name, code, end] of [['Home', 36, 'first'], ['End', 35, 'last']]) {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code });
    await nap(200);
    const now = await rows();
    assert.equal(now[end], 1, name + ' ' + JSON.stringify(now));
  }
  // An answer from the app leaves the open menu alone; Escape shuts the menu, not the panel.
  const menu = () => ev(`!!document.querySelector('[data-control=mono]:open')`);
  const key = async (k, code) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code }); await nap(200); };
  await show(); await nap(150);
  assert.equal(await menu(), true, 'a redraw waits for the menu');
  await key('Escape', 27);
  assert.deepEqual([await menu(), await ev(`!!document.getElementById('venclave')`), await ev(`document.activeElement.getAttribute('data-control')`)], [false, true, 'mono']);
  await click('[data-control=mono]'); await nap(200);
  await click('[data-control=mono] option[value="Courier New"]'); await answer();
  assert.equal(chosen.mono, 'Courier New');
  await choose('mono', 'Consolas');
  await ev(`document.querySelector('.v-list').scrollTop=9999`); await nap(80); await ev(`document.querySelector('.v-list').scrollTop=9999`); await nap(80); await shot('themes-below');
  assert.equal(await ends(), '28px,0px');
  const readable = () => colour('--cds-text-primary');
  const before = await readable(); await choose('contrast', '130'); assert.notEqual(await readable(), before); await choose('contrast', '100');

  // The menus on the plugins' cards look the same, in light mode too.
  await click('.v-views button[value=plugins]'); await answer();
  await ev(`document.documentElement.dataset.mode='light'`); await nap(80);
  await ev(`document.querySelector('.v-form select') || document.querySelector('.v-card [aria-expanded]').click()`); await nap(100);
  await click('.v-form select'); await nap(250); await shot('themes-card');
  assert.deepEqual(await ev(`(()=>{const s=document.querySelector('.v-form select'),o=getComputedStyle(s.options[1]);return [s.matches(':open'),o.backgroundColor,o.color===getComputedStyle(document.querySelector('.v-name')).color]})()`), [true, 'rgba(0, 0, 0, 0)', true]);
  await key('Escape', 27);
  await ev(`document.documentElement.dataset.mode='dark'`);
  await click('.v-views button[value=themes]'); await answer();
  // Light mode, changed where Claude keeps it.
  await click('[data-control="light ocean"]'); await answer();
  await ev(`window.heard=[];addEventListener('storage',e=>heard.push(e.key+' '+JSON.parse(e.newValue).value))`);
  await click('[data-control="mode light"]'); await nap(100);
  assert.deepEqual(await ev(`[heard.join(),document.documentElement.dataset.mode,document.querySelector('[data-control="mode light"]').getAttribute('aria-checked')]`), ['LSS-userThemeMode light', 'light', 'true']);
  const ocean = theme('ocean').light;
  assert.deepEqual([await colour('--cds-surface-1'), await colour('--cds-text-primary')], [ocean.back, ocean.text]);
  await ev(`document.querySelector('.v-list').scrollTop=0`); await shot('themes-light');
  await click('[data-control="mode dark"]'); await nap(100);
  assert.equal(await colour('--cds-surface-1'), grove.back);

  // A theme is made from ours, saved as the user's, put on, and changed again in place.
  await click('[data-control="change nord"]');
  await ev(`(()=>{const n=document.querySelector('[data-control=name]');n.value='Näht/../x';n.dispatchEvent(new Event('input'));const h=document.querySelector('[data-control="hex back"]');h.value='#123456';h.dispatchEvent(new Event('input'))})()`);
  await shot('themes-edit');
  await click('[data-control=save]'); await answer();
  const own = () => themes.status().themes.filter(x => x.own);
  assert.deepEqual([chosen.dark, own().length, own()[0].name, await colour('--cds-surface-1')], ['n-ht-x', 1, 'Näht/../x', '#123456']);
  assert.deepEqual(themes.status().themes.filter(t => !t.more).map(t => t.id), [...featured, 'n-ht-x']);
  assert.equal(await ev(`!!document.querySelector('.v-edit')`), false, 'the editor closes');
  await click('[data-control="change n-ht-x"]'); await click('[data-control=save]'); await answer();
  assert.equal(own().length, 1);
  assert.throws(() => themes.save('../../x', { name: 'x' }));
  // Changed by hand, it shows without a click. Broken, it says so and Claude looks like itself.
  const file = path.join(themes.folder(), 'n-ht-x.json');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('#123456', '#234567')); await nap(500);
  assert.equal(await colour('--cds-surface-1'), '#234567');
  fs.writeFileSync(file, '{"name":"Bad","light":{},"dark":{}}'); await show();
  assert.match(await ev(`document.querySelector('[data-theme-id="n-ht-x"]').textContent`), /light.back must be a colour/);
  assert.equal(await colour('--brand-new'), plain[4]);

  // An update gives every variable and class another first name: the theme still lands, on the same colours.
  chosen.dark = 'grove'; await show();
  await ev(`(()=>{const s=document.getElementById('claude');s.textContent=s.textContent.replace(/--cds-/g,'--next-').replace(/cds-root/g,'next-root');document.documentElement.className='next-root'})()`); await nap(300);
  await show();
  assert.deepEqual(await Promise.all(names.map(n => colour(n.replace('--cds-', '--next-')))), [grove.side, grove.back, grove.card, grove.text, grove.back]);
  assert.equal(await read('--next-font-size-prose'), '17px');
  // And if the names it looks for are gone, the colours still move and those controls are left out.
  await ev(`(()=>{const s=document.getElementById('claude');s.textContent=s.textContent.replace(/transcript-measure|font-size-prose|surface-popover|text-secondary/g,'gone-$&-x')})()`); await nap(300);
  await show(); await ev(`document.querySelector('.v-list').scrollTop=9999`);
  assert.deepEqual(await ev(`['width','size','glass','mono','contrast'].map(k=>!!document.querySelector('[data-control='+k+']'))`), [false, false, false, true, true]);
  assert.equal(await colour('--brand-new'), grove.back);
  // A style that was loading while the theme was changed does not bring the old one back.
  await ev(`(()=>{const l=document.createElement('link');l.id='slow';document.head.append(l)})()`); await nap(150);
  chosen.dark = 'ember'; await show();
  await ev(`document.getElementById('slow').dispatchEvent(new Event('load'))`); await nap(200);
  assert.equal(await colour('--brand-new'), theme('ember').dark.back);
  // Off, nothing of it is left.
  themes.stop(); await nap(1700);
  assert.equal(await ev(`document.querySelectorAll('[id^=ven-ink]').length`), 0);
  assert.equal(await colour('--brand-new'), plain[4]);

  // Text that can be read in every theme of ours.
  const lum = c => { const [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255).map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  await themes.start(ctx);
  for (const x of themes.status().themes.filter(y => !y.own)) for (const m of ['light', 'dark']) for (const ground of ['back', 'side', 'card']) {
    assert(ratio(x[m].text, x[m][ground]) >= 7 && ratio(x[m].dim, x[m][ground]) >= 4.5, `${x.name} ${m} ${ground}: ${ratio(x[m].dim, x[m][ground]).toFixed(1)}`);
  }
  console.log('themes ok');
  return 0;
})().catch(e => { console.log(e.stack); return 1; }).then(async code => {
  themes.stop();
  edge.kill();
  for (let i = 0; i < 20; i++) { await nap(150); try { fs.rmSync(home, { recursive: true, force: true }); break; } catch (e) {} }
  process.exit(code);
});
