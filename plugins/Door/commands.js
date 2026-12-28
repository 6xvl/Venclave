// What the door can be asked. Every command returns plain numbers and names of kinds, never what a chat says.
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
const pages = clean => electron => turn = turn.then(() => askAll(electron, clean), () => askAll(electron, clean));

async function askAll({ webContents }, clean) {
  const all = webContents.getAllWebContents().filter(w => !w.isDestroyed());
  return Promise.all(all.map(w => page(w, clean).catch(e => ({ id: w.id, error: e.message }))));
}

module.exports = {
  ping: async ({ app }) => ({ version: app.getVersion(), pid: process.pid }),
  processes: async ({ app }) => app.getAppMetrics().map(p => ({ pid: p.pid, type: p.type, name: p.name || p.serviceName || '' })),
  pages: pages(false),
  // The same after a cleanup: what is still there is really in use.
  cleaned: pages(true),
};
