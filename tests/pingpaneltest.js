// Our panel for @ and # over a stand-in for Claude's list, in Edge without a window and with a real mouse.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict'), { spawn } = require('child_process');
const plugins = path.join(__dirname, '../plugins/'), home = fs.mkdtempSync(path.join(os.tmpdir(), 'venclave-pings-')), nap = ms => new Promise(r => setTimeout(r, ms));
fs.writeFileSync(home + '/p.html', `<!doctype html><body style="height:900px"><div data-cds=ChatComposer style="position:absolute;left:40px;top:600px;width:500px;height:60px"><div class=ProseMirror contenteditable>x</div></div>`);
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', '--window-size=1000,900', '--user-data-dir=' + home + '/edge', 'file:///' + (home + '/p.html').replace(/\\/g, '/')]);

(async () => {
  let page;
  for (let i = 0; i < 50 && !page; i++) { await nap(200); try { const port = fs.readFileSync(home + '/edge/DevToolsActivePort', 'utf8').split('\n')[0]; page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(x => x.url.includes('p.html')); } catch (e) {} }
  const ws = new WebSocket(page.webSocketDebuggerUrl), waits = new Map(); let id = 0;
  await new Promise(r => (ws.onopen = r)); ws.onmessage = m => { const d = JSON.parse(m.data); if (waits.has(d.id)) waits.get(d.id)(d); };
  const send = (method, params) => new Promise(r => { waits.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async expression => { const r = (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result; if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception.description); return r.result.value; };
  const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
  const agents = [{ name: 'Claude', call: 'claude', about: 'This chat' }, { name: 'Codex', call: 'codex', about: 'Only it' }];
  const start = () => ev(`(()=>{${['_core/motion.js', '_core/icons.js', '_core/Claude/Page/messagebox.js', '_core/Claude/Page/sources.js', 'Providers/pingpanel.js'].map(f => fs.readFileSync(plugins + f, 'utf8')).join('\n')}\nwindow.P=pingPanel(${JSON.stringify(agents)},[{name:'Codex',logo:'data:image/svg+xml,x'}])})();0`);
  // What the person sees: Claude's list, ours, or both.
  const seen = async () => { await nap(260); return ev(`(()=>{const d=document.querySelector('[data-testid=mention-dropdown]'),o=document.querySelectorAll('.ven-ping');return (d&&getComputedStyle(d).opacity==='1'?'claude ':'')+[...o].map(e=>'ours:'+[...e.querySelectorAll('[role=option]:not(.ven-glide)')].map(r=>r.textContent)).join()})()`); };
  const put = inner => ev(`document.getElementById('portal-root').innerHTML='<div data-testid="mention-dropdown"><div data-cds="MentionDropdown">${inner}</div></div>';0`), list = inner => ev(`document.querySelector('[data-cds=MentionDropdown]').innerHTML='${inner}';0`);
  const row = (name, about, on) => `<button role="option"${on ? ' data-highlighted=""' : ''}><span>${name}</span><span>${about}</span></button>`;

  while (await ev(`location.protocol!=='file:'||document.readyState!=='complete'`)) await nap(50);
  await start();
  await ev(`const e=document.createElement('div');e.id='portal-root';document.body.append(e);0`);   // comes with Claude's first popup
  await put('<div>Searching files</div>'); assert.equal(await seen(), 'claude ');
  // A letter for one without a logo, as Claude is on this page.
  await list(row('Claude', 'This chat', 1) + row('Codex', 'Only it')); assert.equal(await seen(), 'ours:CClaudeThis chat,CodexOnly it');
  assert.equal(await ev(`document.querySelectorAll('.ven-face').length+document.querySelector('.ven-ping-title').textContent`), '2Agents');
  await list('<div>No matches</div>'); assert.equal(await seen(), 'claude ');
  await list(row('a.txt', '', 1) + row('b.txt', '')); assert.equal(await seen(), 'ours:a.txt,b.txt'); assert.equal(await ev(`document.querySelectorAll('.ven-face').length`), 0);

  // The highlight is Claude's. A press reaches Claude's row and nobody else, and one beside the panel is left alone.
  await ev(`document.querySelectorAll('[data-cds=MentionDropdown] button')[1].setAttribute('data-highlighted','');document.querySelectorAll('[data-cds=MentionDropdown] button')[0].removeAttribute('data-highlighted');0`); await nap(150);
  assert.equal(await ev(`document.querySelector('.ven-ping [data-highlighted]:not(.ven-glide)').textContent`), 'b.txt');
  await ev(`window.heard=[];document.addEventListener('pointerdown',e=>heard.push('outside'),true);document.querySelectorAll('[data-cds=MentionDropdown] button').forEach(b=>b.addEventListener('click',()=>heard.push(b.textContent)));document.querySelector('.ProseMirror').focus();0`);
  const at = await ev(`(()=>{const r=document.querySelectorAll('.ven-ping [role=option]')[0].getBoundingClientRect();return [r.left+20,r.top+r.height/2]})()`);
  await mouse('mouseMoved', ...at); await mouse('mousePressed', ...at); await mouse('mouseReleased', ...at); await nap(60);
  assert.deepEqual(await ev('heard'), ['a.txt']); assert.equal(await ev(`document.activeElement.className`), 'ProseMirror');
  await mouse('mousePressed', 800, 100); await mouse('mouseReleased', 800, 100); await nap(60); assert.deepEqual(await ev('heard'), ['a.txt', 'outside']);

  // Above the box, also when that grows.
  const gap = () => ev(`document.querySelector('[data-cds=ChatComposer]').getBoundingClientRect().top-document.querySelector('.ven-ping').getBoundingClientRect().bottom`);
  assert.equal(Math.round(await gap()), 8);
  await ev(`document.querySelector('[data-cds=ChatComposer]').style.top='500px';0`); await list(row('c.txt', '', 1)); await nap(260); assert.equal(Math.round(await gap()), 8);

  // It ends: then Claude's shows again and nothing of ours is left.
  await ev(`document.getElementById('portal-root').innerHTML='';0`); assert.equal(await seen(), '');
  await put(row('d.txt', '', 1)); await nap(260); await ev('P.leave();0'); assert.equal(await seen(), 'claude ');
  assert.equal(await ev(`document.querySelectorAll('.ven-ping,[data-ven-muted]').length`), 0);
  console.log('ping panel ok');
  ws.close();
})().catch(e => { console.log(e.stack); process.exitCode = 1; }).finally(async () => { edge.kill(); await nap(800); try { fs.rmSync(home, { recursive: true, force: true }); } catch (e) {} process.exit(); });
