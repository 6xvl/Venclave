const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const { Store } = require('./store');

fs.mkdirSync(path.dirname(workerData.file), { recursive: true });
const store = new Store(workerData.file, workerData.root);
let refresh, query, scheduled;
function answer() {
  scheduled = null;
  const { id, text, chats } = query;
  query = null;
  let hits = [];
  try { hits = store.search(text, chats); } catch {}
  parentPort.postMessage({ id, hits });
}
parentPort.on('message', async request => {
  if (request.type === 'calls' || request.type === 'recall') {
    const { id, type, chats, limit = 40, toolId } = request;
    try {
      if (type === 'recall') {
        const read = () => store.recall(chats, toolId, request.distinguishPending);
        let value = read();
        if (request.distinguishPending && refresh && (value === null || value?.pending)) { await refresh; value = read(); }
        return parentPort.postMessage({ id, recall: value });
      }
      const calls = [], count = Math.max(0, Math.trunc(limit));
      let before = request.before ?? null;
      while (calls.length < count) {
        const page = store.calls(chats, { before, limit: Math.min(32, count - calls.length) });
        if (page.changed) return parentPort.postMessage({ id, ...page });
        calls.push(...page.calls);
        before = page.before;
        if (!before || calls.length === count) break;
        await new Promise(setImmediate);
      }
      parentPort.postMessage({ id, calls, before: calls.length ? before : null });
    } catch { parentPort.postMessage({ id, error: 'ChatSearch request failed' }); }
  } else if (request.text !== undefined) {
    if (query) parentPort.postMessage({ id: query.id, hits: [] });
    query = request;
    scheduled ||= setImmediate(answer);
  } else if (!refresh) {
    refresh = store.refresh().catch(() => {}).finally(() => {
      refresh = null;
      parentPort.postMessage({ refreshed: true });
    });
  }
});
