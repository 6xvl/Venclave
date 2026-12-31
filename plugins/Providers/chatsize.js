// The size of a chat by its newest answer, and which models answered in the last hour. A thread of its own reads the
// transcript from the end, and only as far as it needs.
const { configDir } = require('../_core/Claude/Files/claude-code');
const fs = require('node:fs'), path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const BLOCK = 1 << 20, MOST = 16 * BLOCK, HOUR = 3600000;

function chatSize(file, now = Date.now()) {
  const handle = fs.openSync(file, 'r'), found = { size: 0, model: '', provider: null, answered: {} };
  try {
    const { size } = fs.fstatSync(handle);
    let rest = Buffer.alloc(0);
    for (let end = size; end > 0 && size - end < MOST;) {
      const start = Math.max(0, end - BLOCK), block = Buffer.alloc(end - start);
      fs.readSync(handle, block, 0, block.length, start);
      const all = Buffer.concat([block, rest]), cut = start ? all.indexOf(10) + 1 : 0;
      end = start;
      if (start && !cut) { rest = all; continue; }
      rest = all.subarray(0, cut);
      for (const line of all.subarray(cut).toString().split('\n').reverse()) {
        let row;
        try { row = JSON.parse(line); } catch { continue; }
        if (row.isSidechain || row.isApiErrorMessage) continue;
        // Summed up and nothing answered since: the new size isn't known yet.
        if (!found.size && (row.isCompactSummary || row.subtype === 'compact_boundary')) return null;
        const m = row.type === 'assistant' && row.message, u = m && m.usage;
        if (!u || m.model === '<synthetic>') continue;
        const sum = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), at = Date.parse(row.timestamp);
        if (!sum) continue;
        if (!found.size) Object.assign(found, { size: sum, model: m.model, provider: (/^msg_ven_([\w-]+?)_/.exec(m.id) || [])[1] || null });
        if (now - at >= HOUR) return found;
        found.answered[m.model] ||= at;
      }
    }
    return found.size ? found : null;
  } finally { fs.closeSync(handle); }
}

if (parentPort && workerData?.chatSize) {
  const { chatSize: id, root = path.join(configDir(), 'projects') } = workerData;
  const file = /^[a-f0-9-]{36}$/i.test(id) && fs.readdirSync(root).map(dir => path.join(root, dir, id + '.jsonl')).find(f => fs.existsSync(f));
  parentPort.postMessage(file ? chatSize(file) : null);
}
module.exports = { chatSize };
