// What the door can be asked. Every command returns plain numbers and names of kinds or elements, never what a chat says.
const { tree } = require('./tree');
const { watch } = require('./watch'), { code } = require('./code');
const MB = n => Math.round(n / 1048576 * 10) / 10;

const PATIENCE = Number(process.env.VENCLAVE_DOOR_PATIENCE) || 8000;

// Runs `ask` with Chromium's own inspector on a page, without a port. One that is already in use is shared and left alone.
// A page that never loaded doesn't answer at all, so the wait has an end.
async function inspect(contents, ask) {
  const d = contents.debugger;
  let ours = !d.isAttached();
  const lost = () => { ours = false; };
  if (ours) d.attach('1.3');
  d.once('detach', lost);
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('the page does not answer')), PATIENCE); });
  try { return await Promise.race([ask((method, params) => d.sendCommand(method, params)), late]); }
  finally { clearTimeout(timer); d.removeListener('detach', lost); if (ours) try { d.detach(); } catch (e) { /* the page is gone */ } }
}

async function page(contents, clean) {
  return inspect(contents, async send => {
    if (clean) await send('HeapProfiler.collectGarbage');
    const heap = await send('Runtime.getHeapUsage'), dom = await send('Memory.getDOMCounters');
    return {
      id: contents.id, type: contents.getType(), pid: contents.getOSProcessId(), claude: /^https:\/\/claude\.ai\//.test(contents.getURL()),
      heapUsed: MB(heap.usedSize), heapHeld: MB(heap.totalSize), outsideHeap: MB((heap.embedderHeapUsedSize || 0)), buffers: MB(heap.backingStorageSize || 0),
      nodes: dom.nodes, listeners: dom.jsEventListeners, documents: dom.documents,
    };
  });
}

// One question at a time: two on the same page would take the inspector away from each other.
let turn = Promise.resolve();
const next = job => turn = turn.then(job, job);
const pages = clean => electron => next(() => askAll(electron, clean));

async function askAll({ webContents }, clean) {
  const all = webContents.getAllWebContents().filter(w => !w.isDestroyed());
  return Promise.all(all.map(w => page(w, clean).catch(e => ({ id: w.id, error: e.message }))));
}

// What changes in the top strip of Claude's page, or in the elements a selector names, over some seconds.
function watched({ webContents }, asked, signal) {
  const seconds = Math.min(30, Math.max(0, Number(asked && asked.seconds) || 0)), where = asked && typeof asked.where === 'string' ? asked.where : '';
  return main(webContents, (send, hear) => watch(send, hear, { seconds, where }), PATIENCE + seconds * 1000, signal);
}

// The page with the sidebar: the first of Claude's pages that has an answer.
function main(webContents, ask, patience, signal) {
  return next(async () => {
    for (const w of webContents.getAllWebContents()) {
      if (signal && signal.aborted) throw new Error('nobody waits for the answer any more');
      if (w.isDestroyed() || !/^https:\/\/claude\.ai\//.test(w.getURL())) continue;
      const answer = await alone(w, ask, patience, signal);
      if (answer) return answer;
    }
    throw new Error('no page of Claude with a sidebar is open');
  });
}

// Like `inspect`, for work that switches parts of the inspector on and off. It gets a session of its own, so what somebody
// else has switched on in the same page stays as it is. When the time is over or the caller has gone, every open question
// fails, so `ask` cleans up behind itself before the session ends.
async function alone(contents, ask, patience, signal) {
  const d = contents.debugger, heard = [];
  let end, ours = !d.isAttached(), sessionId, opening;
  const over = new Promise((_, no) => { end = no; }), gone = () => end(new Error('nobody waits for the answer any more')), lost = () => { ours = false; end(new Error('the inspector was taken away')); };
  over.catch(() => {});
  if (ours) d.attach('1.3');
  d.once('detach', lost);
  const timer = setTimeout(() => end(new Error('the page does not answer')), patience);
  if (signal) signal.addEventListener('abort', gone);
  const send = (method, params) => Promise.race([d.sendCommand(method, params || {}, sessionId), over]);
  const hear = f => { const mine = (_, method, params, session) => { if (session === sessionId) f(method, params); }; heard.push(mine); d.on('message', mine); };
  try {
    const { targetInfo } = await send('Target.getTargetInfo');
    opening = d.sendCommand('Target.attachToTarget', { targetId: targetInfo.targetId, flatten: true });
    ({ sessionId } = await Promise.race([opening, over]));
    return await ask(send, hear);
  } finally {
    clearTimeout(timer); d.removeListener('detach', lost); if (signal) signal.removeEventListener('abort', gone);
    for (const f of heard) d.removeListener('message', f);
    // Also a session that opens only now, after the wait was given up. Letting go of our own inspector closes it anyway.
    if (ours) try { d.detach(); } catch (e) { /* the page is gone */ }
    if (opening) opening.then(o => ours || d.sendCommand('Target.detachFromTarget', { sessionId: o.sessionId })).catch(() => { /* never opened, or gone */ });
  }
}

module.exports = {
  ping: async ({ app }) => ({ version: app.getVersion(), pid: process.pid }),
  processes: async ({ app }) => app.getAppMetrics().map(p => ({ pid: p.pid, type: p.type, name: p.name || p.serviceName || '' })),
  pages: pages(false),
  // The same after a cleanup: what is still there is really in use.
  cleaned: pages(true),
  watch: watched,
  tree: ({ webContents }, asked, signal) => main(webContents, (send, hear) => tree(send, hear, Math.max(0, Math.floor(Number(asked?.from)) || 0), asked?.token, signal), PATIENCE, signal),
  // A piece of the code the page is running, from the given place in the list on.
  code: ({ webContents }, asked, signal) => main(webContents, (send, hear) => code(send, hear, Math.max(0, Math.floor(Number(asked && asked.from)) || 0)), PATIENCE, signal),
};
