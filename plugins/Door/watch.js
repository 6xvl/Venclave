// What changes in a strip of Claude's page, when, and which of its functions draw the elements concerned.
// Runs inside the page, only looks, and names elements by tag, classes and data- attribute names, never by their text.
const LIMIT = 400;   // rows kept of the first look, and again of the changes, so a busy page can't grow the answer without end

function record(seconds, where, limit) {
  const root = document.querySelector('.dframe-root');
  if (!root) return null;
  const log = [], functions = [], began = performance.now(), known = new Map(); let room = limit, left = 0;
  const name = e => e.tagName.toLowerCase() + '.' + String(e.getAttribute('class') || '').trim().split(/\s+/).slice(0, 6).join('.').slice(0, 90)
    + e.getAttributeNames().filter(n => n.startsWith('data-')).slice(0, 4).map(n => '[' + n + ']').join('');
  const say = row => { if (room-- > 0) log.push({ at: Math.round(performance.now() - began), ...row }); else left++; };
  const cut = what => { if (left) log.push({ at: Math.round(performance.now() - began), cut: left, of: what }); room = limit; left = 0; };

  // React keeps for every element which functions drew it.
  const owners = e => {
    const key = Object.keys(e).find(k => k.startsWith('__reactFiber$')), out = [];
    for (let f = key && e[key]; f && out.length < 10; f = f.return) {
      const t = f.type, fn = typeof t === 'function' ? t : t && (typeof t.type === 'function' ? t.type : t.render);
      if (typeof fn !== 'function') continue;
      let i = functions.indexOf(fn); if (i < 0) i = functions.push(fn) - 1;
      if (out.at(-1) !== i) out.push(i);
    }
    return out;
  };
  const here = () => where ? [...document.querySelectorAll(where)] : [...root.querySelectorAll('*')].filter(e => {
    if (e.namespaceURI !== 'http://www.w3.org/1999/xhtml') return false;
    const r = e.getBoundingClientRect(); return r.width && r.height && r.top < 48 && r.height < 64;
  });
  const state = e => {
    if (!e.isConnected) return { is: 'gone' };
    const r = e.getBoundingClientRect(), place = [r.left, r.top, r.width, r.height].map(Math.round).join();
    if (!r.width || !r.height) return { is: 'no size', place };
    if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return { is: 'hidden', place };
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return { is: 'off screen', place };
    const top = document.elementFromPoint(x, y);
    if (top && !e.contains(top) && !top.contains(e)) return { is: 'covered', by: name(top), place };
    return { is: 'shown', place };
  };
  // How far it moved and grew. What came or went has no step.
  const step = c => { if (!c.was || !c.place) return ''; const a = c.was.split(','), b = c.place.split(','); return [b[0] - a[0], b[1] - a[1], ...(b[2] === a[2] && b[3] === a[3] ? [] : [b[2] - a[2], b[3] - a[3]])].join(); };
  const look = first => {
    for (const e of here()) if (!known.has(e)) known.set(e, { name: name(e), drawnBy: owners(e), parent: e.parentElement, now: first ? null : { is: 'not there' } });
    const changed = new Map();
    for (const [e, k] of known) {
      const s = state(e), old = k.now;
      if (old && old.is === s.is && old.by === s.by && old.place === s.place) continue;
      k.now = s; changed.set(e, { from: old && old.is, was: old && old.place, ...s });
    }
    for (const [e, c] of changed) {
      const k = known.get(e), above = changed.get(k.parent);
      if (!first && above && above.is === c.is && above.from === c.from && step(above) === step(c)) continue;   // it only went along with its parent
      say({ what: k.name, ...c, drawnBy: k.drawnBy });
    }
    for (const [e, k] of known) if (k.now.is === 'gone') known.delete(e);
  };
  look(true); cut('the first look');
  const marks = new MutationObserver(list => { for (const m of list) say({ mark: m.attributeName, on: name(m.target), is: m.target.hasAttribute(m.attributeName) ? 'set' : 'taken off' }); });
  for (const e of [document.documentElement, root]) marks.observe(e, { attributes: true });
  let timer;
  const stop = () => { clearInterval(timer); marks.disconnect(); };
  return { stop, done: new Promise(done => {
    timer = setInterval(() => {
      look(false);
      if (performance.now() - began < seconds * 1000) return;
      stop(); cut('the changes'); done({ log, functions });
    }, 80);
  }) };
}

// The answer, with every function as file:line:column of Claude's own code.
async function watch(send, hear, { seconds, where }) {
  const files = new Map();
  hear((method, p) => { if (method === 'Debugger.scriptParsed') files.set(p.scriptId, p.url.split(/[?#]/)[0].split('/').pop()); });
  let watcher, result;
  try {
    const got = await send('Runtime.evaluate', { expression: `(${record})(${JSON.stringify(seconds)},${JSON.stringify(where)},${LIMIT})` });
    if (got.exceptionDetails) throw new Error('the page could not be watched: is the selector right?');
    watcher = got.result;
    if (!watcher.objectId) return null;
    result = (await send('Runtime.callFunctionOn', { objectId: watcher.objectId, functionDeclaration: 'function(){return this.done}', awaitPromise: true })).result;
    const part = async name => (await send('Runtime.getProperties', { objectId: result.objectId, ownProperties: true })).result.find(p => p.name === name).value.objectId;
    const log = (await send('Runtime.callFunctionOn', { objectId: result.objectId, functionDeclaration: 'function(){return this.log}', returnByValue: true })).result.value;
    // A debugger that is on would stop at a `debugger` statement, so stopping is switched off first.
    await send('Debugger.setSkipAllPauses', { skip: true }).catch(() => {});
    await send('Debugger.enable'); await send('Debugger.setSkipAllPauses', { skip: true });
    const at = [];
    for (const p of (await send('Runtime.getProperties', { objectId: await part('functions'), ownProperties: true })).result.filter(p => /^\d+$/.test(p.name))) {
      const inside = (await send('Runtime.getProperties', { objectId: p.value.objectId, ownProperties: true })).internalProperties || [];
      const l = (inside.find(i => i.name === '[[FunctionLocation]]') || { value: {} }).value.value;
      at[p.name] = l ? `${files.get(l.scriptId) || '?'}:${l.lineNumber + 1}:${l.columnNumber}` : '?';
    }
    return log.map(row => row.drawnBy ? { ...row, drawnBy: row.drawnBy.map(i => at[i]) } : row);
  } finally {
    if (watcher && watcher.objectId) await send('Runtime.callFunctionOn', { objectId: watcher.objectId, functionDeclaration: 'function(){this.stop()}' }).catch(() => {});
    for (const o of [watcher, result]) if (o && o.objectId) await send('Runtime.releaseObject', { objectId: o.objectId }).catch(() => {});
  }
}

module.exports = { watch, record };
