// A page in Edge without a window, with a real mouse and keyboard. Every run has its own port and folder.
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const nap = ms => new Promise(r => setTimeout(r, ms));

module.exports = async function edge(html, { width = 1100, height = 900, shots, offline = false } = {}) {
  const temp = path.join(os.tmpdir(), 'venclave-edge-');
  if (process.platform === 'win32' && (temp.startsWith('\\\\?\\') || temp.length > 190)) {
    throw Error('Edge test profile path is too long or uses an extended path. Use a shorter TEMP folder.');
  }
  const home = fs.mkdtempSync(temp), file = home + '/venclave-test.html';
  fs.writeFileSync(file, html);
  const app = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', ...(offline ? ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'] : []), `--window-size=${width},${height}`, '--user-data-dir=' + home + '/edge', 'file:///' + file.replace(/\\/g, '/')]);
  let t;
  for (let i = 0; i < 60 && !t; i++) {
    await nap(150);
    try {
      const port = fs.readFileSync(home + '/edge/DevToolsActivePort', 'utf8').split('\n')[0];
      t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(x => x.url.includes('venclave-test.html'));
    } catch (e) {}
  }
  const ws = new WebSocket(t.webSocketDebuggerUrl), waits = new Map();
  await new Promise(r => { ws.onopen = r; });
  let id = 0;
  ws.onmessage = m => { const d = JSON.parse(m.data); if (waits.has(d.id)) { waits.get(d.id)(d); waits.delete(d.id); } };
  const send = (method, params = {}) => new Promise(r => { waits.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async e => {
    const r = (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result;
    if (r.exceptionDetails) throw new Error(e.slice(0, 200) + ': ' + r.exceptionDetails.exception.description);
    return r.result.value;
  };
  const middle = sel => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)throw new Error('not there');e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  const mouse = (type, p, button = 'none') => send('Input.dispatchMouseEvent', { type, ...p, button, clickCount: button === 'none' ? 0 : 1 });
  const over = async sel => { const p = await middle(sel); await mouse('mouseMoved', p); await nap(30); return p; };
  // The empty page before it is complete too.
  while (!await ev(`document.readyState === 'complete' && location.href.includes('venclave-test.html')`)) await nap(50);
  return {
    home, ev, nap, over, send,
    async click(sel, button = 'left') { const p = await over(sel); await mouse('mousePressed', p, button); await mouse('mouseReleased', p, button); await nap(60); },
    // From the middle of an element over some points, and let go at the last one.
    async drag(sel, points) {
      const from = await over(sel);
      await mouse('mousePressed', from, 'left');
      for (const [x, y] of points) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 }); await nap(20); }
      const [x, y] = points[points.length - 1];
      await mouse('mouseReleased', { x, y }, 'left'); await nap(150);
      return from;
    },
    async key(name, code) { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code }); await nap(60); },
    async shot(name, clip) { if (shots) { await nap(200); fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from((await send('Page.captureScreenshot', clip && { clip })).result.data, 'base64')); } },
    async close() { app.kill(); for (let i = 0; i < 20; i++) { await nap(150); try { fs.rmSync(home, { recursive: true, force: true }); return; } catch (e) {} } },
  };
};
