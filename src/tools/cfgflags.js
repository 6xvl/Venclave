// Set the app's effective telemetry consent flags through the main inspector (:9231).
// Usage: node tools\cfgflags.js set <essential:true|false> <nonessential:true|false>
// Prints the previous {essential,nonessential} values as JSON. Run while the inspector is up.
const args = process.argv.slice(2);
if (args[0] !== 'set') {
  console.error('usage: node tools\\cfgflags.js set <essential> <nonessential>');
  process.exit(2);
}
const wantE = args[1] === 'true';
const wantN = args[2] === 'true';
const list = await (await fetch('http://127.0.0.1:9231/json/list')).json();
const ws = new WebSocket(list[0].webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let nextId = 1;
const pending = new Map();
const events = [];
let wake = null;
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id) {
    const p = pending.get(m.id);
    if (p) { pending.delete(m.id); p.resolve(m); }
    return;
  }
  events.push(m);
  if (wake) { const w = wake; wake = null; w(); }
};
function send(method, params = {}) {
  const id = nextId++;
  return new Promise(resolve => {
    pending.set(id, { resolve });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function waitEvent(method, timeoutMs = 8000) {
  const start = Date.now();
  for (;;) {
    const i = events.findIndex(e => e.method === method);
    if (i >= 0) return events.splice(i, 1)[0];
    if (Date.now() - start > timeoutMs) throw new Error('timeout waiting for ' + method);
    await new Promise(r => { wake = r; setTimeout(r, 100); });
  }
}
function locOf(src, idx) {
  const before = src.slice(0, idx);
  const lineNumber = (before.match(/\n/g) || []).length;
  return { lineNumber, columnNumber: idx - (before.lastIndexOf('\n') + 1) };
}

try {
  await send('Debugger.enable');
  await new Promise(r => setTimeout(r, 300));
  const scripts = [];
  for (const e of events.splice(0)) if (e.method === 'Debugger.scriptParsed') scripts.push(e.params);
  for (;;) {
    const i = events.findIndex(e => e.method === 'Debugger.scriptParsed');
    if (i < 0) break;
    scripts.push(events.splice(i, 1)[0].params);
  }

  let script = null;
  let src = '';
  let anchorIdx = -1;
  let varName = '';
  let targetBase = '';
  try {
    const fnRes = await send('Runtime.evaluate', {
      expression: `(() => {
        const Module = process.mainModule.require('module');
        for (const [key, m] of Object.entries(Module._cache)) {
          if (!key.endsWith('.js') || !key.includes('.vite')) continue;
          const ex = m && m.exports;
          if (!ex || typeof ex !== 'object') continue;
          for (const k of Object.keys(ex)) {
            let s = '';
            try { s = String(ex[k]); } catch (e) { continue; }
            if (typeof ex[k] === 'function' && s.length < 400 && s.includes('return wh().')) return key;
          }
        }
        return '';
      })()`,
      returnByValue: true,
    });
    const file = fnRes && fnRes.result && fnRes.result.result && fnRes.result.result.value;
    if (typeof file === 'string' && file) targetBase = file.split(/[\\/]/).pop();
  } catch (e) {}
  const allCandidates = scripts.filter(s => s.url && s.url.endsWith('.js') && (s.url.includes('index.chunk') || s.url.includes('app.asar') || s.url.includes('.vite')));
  let candidates = allCandidates.sort((a, b) => Number(b.url.includes('index.chunk-')) - Number(a.url.includes('index.chunk-')));
  if (targetBase) {
    const preferred = scripts.filter(s => s.url && s.url.endsWith(targetBase));
    if (preferred.length) candidates = preferred;
  }
  for (const s of candidates) {
    const r = await send('Debugger.getScriptSource', { scriptId: s.scriptId });
    const text = r.result && r.result.scriptSource;
    if (!text) continue;
    const msgIdx = text.indexOf('could not tell the open pages that telemetry is allowed');
    if (msgIdx < 0) continue;
    const funcStart = text.lastIndexOf('function ', msgIdx);
    const slice = text.slice(Math.max(0, funcStart), msgIdx);
    const m = slice.match(/let\{disableEssential:[^}]+\}=([A-Za-z_$][\w$]*)\.config\.telemetry/);
    if (!m) continue;
    const rel = slice.indexOf(m[0]);
    const retIdx = text.indexOf('return ' + m[1] + '}', msgIdx);
    if (retIdx < 0) continue;
    script = s; src = text; varName = m[1]; anchorIdx = retIdx;
    break;
  }
  if (!script) throw new Error('telemetry config anchor not found in main bundle');
  const loc = locOf(src, anchorIdx);
  const bp = await send('Debugger.setBreakpoint', { location: { scriptId: script.scriptId, ...loc } });
  if (bp.error) throw new Error('breakpoint failed: ' + JSON.stringify(bp.error));

  const triggerExpr = `(() => {
    const Module = process.mainModule.require('module');
    for (const [key, m] of Object.entries(Module._cache)) {
      if (!key.endsWith('.js') || !key.includes('.vite')) continue;
      const ex = m && m.exports;
      if (!ex || typeof ex !== 'object') continue;
      for (const k of Object.keys(ex)) {
        let s = '';
        try { s = String(ex[k]); } catch (e) { continue; }
        if (typeof ex[k] !== 'function' || s.length > 400) continue;
        if (s.includes('return wh().')) {
          try { ex[k](); return 'called'; } catch (e) {}
        }
      }
    }
    throw new Error('no trigger found');
  })()`;
  const trigger = send('Runtime.evaluate', { expression: triggerExpr, returnByValue: true });
  const first = await Promise.race([
    waitEvent('Debugger.paused', 6000).then(p => ({ paused: p })),
    trigger.then(r => ({ trigger: r })),
    new Promise(r => setTimeout(() => r({ timeout: true }), 6500)),
  ]);
  if (!first.paused) {
    const info = first.trigger ? JSON.stringify(first.trigger.result || first.trigger.error) : 'timeout';
    throw new Error('breakpoint not hit: ' + info);
  }
  const paused = first.paused;
  const frame = paused.params.callFrames[0];
  const expr = `(() => { const t = ${varName}.config.telemetry; const prev = { essential: t.disableEssential, nonessential: t.disableNonessential }; t.disableEssential = ${wantE ? 'true' : 'false'}; t.disableNonessential = ${wantN ? 'true' : 'false'}; return JSON.stringify(prev); })()`;
  const mut = await send('Debugger.evaluateOnCallFrame', { callFrameId: frame.callFrameId, expression: expr, returnByValue: true });
  const prev = mut.result && mut.result.result && mut.result.result.value;
  if (typeof prev !== 'string') throw new Error('mutation failed: ' + JSON.stringify(mut.result || mut.error));
  await send('Debugger.removeBreakpoint', { breakpointId: bp.result.breakpointId });
  await send('Debugger.resume');
  await trigger;
  console.log(prev);
} catch (e) {
  console.error('cfgflags: ' + (e && e.message ? e.message : String(e)));
  process.exitCode = 1;
} finally {
  try { ws.close(); } catch (e) {}
}
