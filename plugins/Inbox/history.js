const fs = require('fs');
const path = require('path');
const { parentPort, workerData } = require('worker_threads');
const { identify, recent } = require('../_core/chat-models');

async function scan(file, offset, models) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return { offset: 0, models: [] };
    if (offset > stat.size) { offset = 0; models = []; }
    if (offset === stat.size) return { offset, models };
    let parts = [], length = 0, end = offset;
    for await (const chunk of handle.createReadStream({ start: offset, end: stat.size - 1, autoClose: false })) {
      for (let start = 0; start < chunk.length;) {
        const line = chunk.indexOf(10, start), stop = line < 0 ? chunk.length : line;
        length += stop - start;
        if (length <= 8 * 1024 * 1024) parts.push(chunk.subarray(start, stop));
        if (line < 0) break;
        if (length <= 8 * 1024 * 1024) {
          try {
            const row = JSON.parse(Buffer.concat(parts).toString());
            if (row.type === 'assistant') {
              const msg = row.message;
              const model = identify(msg?.model, /^msg_ven_([^_]+)_/.exec(msg?.id)?.[1]);
              if (model) models = recent(models, { ...model, at: Date.parse(row.timestamp) || 0 });
            }
          } catch {}
        }
        offset = end + line + 1;
        parts = []; length = 0; start = line + 1;
      }
      end += chunk.length;
    }
    return { offset, models };
  } finally { await handle.close(); }
}
const files = new Map();
if (parentPort) parentPort.on('message', async ({ id, saved }) => {
  try {
    if (!/^[a-f0-9-]{36}$/i.test(id)) return parentPort.postMessage(null);
    const read = file => scan(file, saved?.offset || 0, saved?.models || []);
    if (files.has(id)) {
      try { return parentPort.postMessage(await read(files.get(id))); }
      catch (e) { if (e.code !== 'ENOENT') throw e; files.delete(id); }
    }
    const dirs = await fs.promises.readdir(workerData, { withFileTypes: true });
    for (const dir of dirs) if (dir.isDirectory()) {
      try {
        const file = path.join(workerData, dir.name, id + '.jsonl');
        const result = await read(file);
        files.set(id, file);
        return parentPort.postMessage(result);
      } catch (e) { if (e.code !== 'ENOENT') break; }
    }
  } catch {}
  parentPort.postMessage(null);
});
module.exports = { scan };
