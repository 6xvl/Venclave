// The motion of the / menu on a stand-in for Claude's, in Edge without a window.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict'), { spawn } = require('child_process');
const plugins = path.join(__dirname, '../plugins/'), home = fs.mkdtempSync(path.join(os.tmpdir(), 'venclave-slash-')), nap = ms => new Promise(r => setTimeout(r, ms));
fs.writeFileSync(home + '/p.html', `<!doctype html><body style="height:900px"><div data-cds=ChatComposer style="position:absolute;left:40px;top:600px;width:500px;height:60px"><div class=ProseMirror contenteditable>x</div></div>`);
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', '--window-size=1000,900', '--user-data-dir=' + home + '/edge', 'file:///' + (home + '/p.html').replace(/\\/g, '/')]);

(async () => {
  let page;
  for (let i = 0; i < 50 && !page; i++) { await nap(200); try { const port = fs.readFileSync(home + '/edge/DevToolsActivePort', 'utf8').split('\n')[0]; page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(x => x.url.includes('p.html')); } catch (e) {} }
  const ws = new WebSocket(page.webSocketDebuggerUrl), waits = new Map(); let id = 0;
  await new Promise(r => (ws.onopen = r)); ws.onmessage = m => { const d = JSON.parse(m.data); if (waits.has(d.id)) waits.get(d.id)(d); };
  const send = (method, params) => new Promise(r => { waits.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async expression => { const r = (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result; if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception.description); return r.result.value; };
  while (await ev(`location.protocol!=='file:'||document.readyState!=='complete'`)) await nap(50);
  await ev(`(()=>{${['_core/motion.js', '_core/Claude/Page/messagebox.js', '_core/Claude/Page/slashmenu.js', 'Providers/slashmenu.js'].map(f => fs.readFileSync(plugins + f, 'utf8')).join('\n')}\nwindow.S=slashMenu();window.M=Motion})();0`);
  // As Claude does it: in the page at once, hidden until it has a place, and out again at once.
  await ev(`window.row=(n,on)=>'<div role="menuitem" style="height:30px"'+(on?' data-highlighted=""':'')+'><span>'+n+'</span></div>';
    window.put=(place,rows)=>{const h=document.createElement('div');h.innerHTML='<div class="cds-root"><div role="menu" id="real" data-positioning="floating" data-placement="'+place+'" style="position:absolute;visibility:hidden;top:-900px;left:40px;width:260px"><div class="cds-menu-scroller" style="max-height:300px;overflow:auto"><div>'+rows+'</div></div></div></div>';document.body.append(h);
      const m=h.querySelector('[role=menu]');const at=()=>Promise.resolve().then(()=>{m.style.top=(m.dataset.placement==='bottom-start'?window.edge+70:window.edge-m.offsetHeight)+'px';m.style.visibility=''});at();new ResizeObserver(at).observe(m);m.at=at;return h};window.edge=590;
    window.menu=()=>document.querySelector('#real');window.copies=()=>document.querySelectorAll('body>[inert]').length;0`);
  const box = () => ev(`(()=>{const r=menu().getBoundingClientRect();return [Math.round(r.top),Math.round(r.bottom)]})()`);

  assert.equal(await ev(`(async()=>{window.h=put('top-start',row('a',1)+row('b')+row('c')+row('d'));await new Promise(r=>setTimeout(r));return menu().getAnimations().length})()`), 1); await nap(300); assert.deepEqual(await box(), [470, 590]);
  assert.equal(await ev(`document.querySelectorAll('.ven-glide').length+menu().className`), '1ven-slash');

  // Claude marks the row while someone types, also later on.
  assert.equal(await ev(`(async()=>{const r=menu().querySelectorAll('[role=menuitem]'),said=[];for(const look of ['fill','ring']){r[0].setAttribute('data-cds-list-focus',look);await 0;await 0;said.push(r[0].getAttribute('data-cds-list-focus'))}return said.join()})()`), 'plain,plain');

  // Fewer rows: it shrinks from where it was, and its lower edge stays at the message box in every frame.
  const way = await ev(`(async()=>{const seen=[];document.querySelector('#real .cds-menu-scroller>div').innerHTML=row('a',1);for(let i=0;i<30;i++){await new Promise(r=>requestAnimationFrame(r));await new Promise(r=>setTimeout(r));const r=menu().getBoundingClientRect();seen.push([r.height,r.bottom])}return seen})()`);
  assert.ok(way.some(([h]) => h > 35 && h < 120), 'no height on the way'); assert.ok(way.every(([, b]) => Math.abs(b - 590) < 1.5), JSON.stringify(way));
  assert.deepEqual(await box(), [560, 590]);

  // The message box grows, and there is no room above any more: Claude moves it, and nothing here holds it back.
  await ev(`window.edge=510;menu().at();0`); await nap(60); assert.deepEqual(await box(), [480, 510]);
  await ev(`menu().dataset.placement='bottom-start';menu().at();0`); await nap(60); assert.deepEqual(await box(), [580, 610]);
  await ev(`menu().dataset.placement='top-start';window.edge=590;menu().at();0`); await nap(60);

  // A submenu comes from its side. One in place of another doesn't start again.
  await ev(`window.f=put('right-start',row('x',1));0`); await nap(260); assert.equal(await ev(`f.querySelector('[role=menu]').className`), 'ven-slash');
  assert.equal(await ev(`(async()=>{f.remove();await new Promise(r=>setTimeout(r));return copies()})()`), 1); await nap(200); assert.equal(await ev('copies()'), 0);
  assert.equal(await ev(`(async()=>{h.remove();window.h=put('top-start',row('z',1));await new Promise(r=>setTimeout(r,20));return copies()+menu().getAnimations().length})()`), 0);

  // Closed: a copy fades that nobody can press or find, and then nothing is left.
  assert.deepEqual(await ev(`(async()=>{h.remove();await new Promise(r=>setTimeout(r));const c=document.querySelector('body>[inert]');return [copies(),c.querySelectorAll('[id],[role=menu]').length,document.querySelectorAll('.ven-slash').length]})()`), [1, 0, 1]);
  await nap(200); assert.equal(await ev(`document.querySelectorAll('.ven-slash,body>[inert]').length`), 0);

  // The settings for the chat, two on a line: only between the two lines, and not in what is found while typing.
  await ev(`window.line='<div role="separator" style="height:1px"></div>';window.set=(n,v)=>'<div role="menuitem" style="display:flex"><span>'+n+'</span>'+(v?'<span class="text-caption">'+v+'</span>':'')+'</div>';
    window.h=put('top-start',row('a',1)+line+set('Model','Opus')+set('Permission mode','Bypass')+set('Plugins')+set('Compact')+line+row('All commands'));0`); await nap(260);
  const cells = () => ev(`[...menu().querySelectorAll('[role=menuitem]:not(.ven-glide)')].map(e=>{const r=e.getBoundingClientRect();return [(e.dataset.venShort==='value'?e.children[1]:e).textContent.trim(),e.title,Math.round(r.top-menu().getBoundingClientRect().top),r.width>200].join('|')}).join()`);
  assert.equal(await cells(), 'a||0|true,Opus|Model: Opus|31|false,Bypass|Permission mode: Bypass|31|false,Plugins||59|false,Compact||59|false,All commands||88|true');
  // Another value while it is open, and the name of it is still there to be read out.
  assert.equal(await ev(`(async()=>{const e=menu().querySelector('[data-ven-short=value]');e.children[1].firstChild.data='Haiku';await new Promise(r=>setTimeout(r));return e.title+'|'+getComputedStyle(e.children[0]).display})()`), 'Model: Haiku|block');
  await ev(`document.querySelector('#real .cds-menu-scroller>div').lastElementChild.remove();0`); await nap(260);
  assert.equal(await ev(`menu().querySelectorAll('[data-ven-short],[data-ven-pairs],[title]').length`), 0);
  await ev('h.remove();0'); await nap(200);

  // What the menu shows isn't under the message box as well, but a new chat keeps it.
  assert.equal(await ev(`(()=>{const d=document.createElement('div');d.innerHTML=['local_a','new',''].map(id=>'<div data-session-id="'+id+'"><button data-testid="composer-row-environment">x</button><span data-testid="composer-mode-chip">y</span><button data-testid="composer-row-folder">z</button></div>').join('');document.body.append(d);const r=[...d.children].map(c=>c.innerText.replace(/\\s/g,'')).join();d.remove();return r})()`), 'z,xyz,xyz');

  // A mode with a warning is a dot, with neither its text nor its button.
  assert.deepEqual(await ev(`(()=>{const d=document.createElement('div');d.dataset.sessionId='local_a';d.innerHTML='<span data-testid="composer-mode-chip" style="display:inline-flex;height:24px"><span class="text-warning" title="Bypass">Bypass permissions</span><button>x</button></span>';document.body.append(d);const c=d.firstChild,r=[Math.round(c.getBoundingClientRect().width),getComputedStyle(c.firstChild,'::before').width,c.lastChild.offsetWidth];d.remove();return r})()`), [20, '8px', 0]);

  await ev(`window.h=put('top-start',row('a',1));0`); await nap(200); await ev('S.leave();0');
  assert.equal(await ev(`document.querySelectorAll('.ven-slash,.ven-glide').length+menu().className`), '0'); assert.deepEqual(await box(), [560, 590]);
  console.log('slash menu ok');
  ws.close();
})().catch(e => { console.log(e.stack); process.exitCode = 1; }).finally(async () => { edge.kill(); await nap(800); try { fs.rmSync(home, { recursive: true, force: true }); } catch (e) {} process.exit(); });
