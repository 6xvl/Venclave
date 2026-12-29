const fs = require('node:fs');
const path = require('node:path');
const { memory, write, count } = require('./state');
const LIMIT = 5;

// How many handovers each first job had. It stands beside the bots, so that starting one over doesn't give a job new ones.
function steps(dir, store) {
  const file = path.join(dir, '.handovers.json');
  function load() {
    const counts = memory(file);
    if (Object.values(counts).every(count)) return counts;
    // Damaged: what the jobs known now have left can't be told, so they have none. Later jobs count from the start.
    let backup = `${file}.damaged`, i = 0;
    while (fs.existsSync(backup)) backup = `${file}.damaged.${++i}`;
    fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
    const roots = store.ids().map(id => store.load(id)).flatMap(state => [state.finished?.root, ...(state.outbox || []).map(row => row.lineage?.root)]);
    const fresh = Object.fromEntries(roots.filter(Boolean).map(root => [root, LIMIT]));
    write(file, JSON.stringify(fresh));
    return fresh;
  }
  const set = (root, count) => write(file, JSON.stringify({ ...load(), [root]: count }));
  return {
    used: root => load()[root] || 0,
    // Counted before the work is queued: a crash in between costs a step and never adds one.
    during(root, step, queue) {
      const before = load()[root] || 0;
      set(root, step);
      try { queue(); } catch (err) { try { set(root, before); } catch {} throw err; }
    },
  };
}
module.exports = { steps, LIMIT };
