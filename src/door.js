// Live eval into the Claude desktop app (Electron 44). Usage: node door.js <file.js | -e "code"> [--main | --wc <id>]
// --main: run in the main process. --wc <id>: run in that webContents (list them with --main and `wcs()`).
// Default: the first window's webContents. Inspector = hook\snips\inspector.c (napi hook -> inspector.open(9231)).
const fs = require('fs');
const args = process.argv.slice(2);
const main = args.includes('--main');
const wc = args.includes('--wc') ? +args[args.indexOf('--wc') + 1] : null;
const src = args[0] === '-e' ? args[1] : fs.readFileSync(args[0], 'utf8');
const PRE = `const __venclaveRoot=${JSON.stringify(__dirname)};` +
  `const electron=process.mainModule.require('electron');` +
  `const wcs=()=>electron.webContents.getAllWebContents().map(w=>({id:w.id,type:w.getType(),url:w.getURL().slice(0,120)}));`;

(async () => {
  let list;
  try { list = await (await fetch('http://127.0.0.1:9231/json/list')).json(); }
  catch { console.log('inspector not up: run node tools/t.js arm'); process.exit(1); }
  const ws = new WebSocket(list[0].webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  const target = wc != null ? `electron.webContents.fromId(${wc})` : `electron.BrowserWindow.getAllWindows()[0].webContents`;
  const expr = main
    ? `(async()=>{${PRE}try{const r=await (async()=>{${src}})();return typeof r==='string'?r:JSON.stringify(r,null,1)}catch(e){return 'ERR '+e.stack}})()`
    : `(()=>{${PRE}return ${target}.executeJavaScript(${JSON.stringify(
        `(async()=>{try{const r=await (async()=>{${src}})();return typeof r==='string'?r:JSON.stringify(r,null,1)}catch(e){return 'ERR '+e.stack}})()`)})})()`;
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true } }));
  ws.onmessage = m => {
    const d = JSON.parse(m.data); if (d.id !== 1) return;
    const r = d.result?.result;
    const out = d.result?.exceptionDetails ? 'EXC ' + JSON.stringify(d.result.exceptionDetails) : (typeof r?.value === 'string' ? r.value : JSON.stringify(r));
    console.log(out);
    if (/^(ERR|EXC) /.test(out)) process.exitCode = 1;
    ws.close();
  };
})();
