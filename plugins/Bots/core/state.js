const { rank } = require('./access');
const fs = require('node:fs');
const path = require('node:path');

function read(file, fallback) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (err) { if (err.code !== 'ENOENT') throw err; return fallback; }
}
// A damaged file is not an empty one: it may have held paid starts and news.
function memory(file) {
  try {
    const value = JSON.parse(read(file, '{}'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : { damaged: true };
  } catch (err) { if (err instanceof SyntaxError) return { damaged: true }; throw err; }
}
const text = value => typeof value === 'string';
const map = value => !!value && typeof value === 'object' && !Array.isArray(value);
const count = value => Number.isInteger(value) && value >= 0;
const list = fits => value => Array.isArray(value) && value.every(fits);
// Each field is left out or has the shape its readers count on.
const shape = fields => value => map(value) && Object.entries(fields).every(([key, fits]) => value[key] === undefined || fits(value[key]));
const has = (...keys) => value => keys.every(key => value[key] !== undefined);
const both = (a, b) => value => a(value) && b(value);
const job = { root: text, step: count, history: value => map(value) && Object.values(value).every(list(text)) };
const row = both(shape({ may: mode => rank(mode) >= 0, place: text, id: text, ready: Number.isFinite, dossier: text, pr: both(shape({ reason: text, login: text, time: value => Number.isFinite(value) && Math.abs(value) <= 8640000000000000 }), has('reason', 'time')), handover: text, url: text, count, lineage: both(shape(job), has('root', 'step')) }), has('id', 'ready'));
const fits = shape({
  due: both(shape({ at: Number.isFinite, every: Number.isFinite }), has('at', 'every')),
  budget: both(shape({ time: Number.isFinite, starts: list(Number.isFinite) }), has('time', 'starts')),
  outbox: list(value => row(value) && (value.may === undefined) === (value.place === undefined) && !!(value.handover || value.dossier)),
  inFlight: both(list(text), value => value.length > 0),
  stats: shape({ last: Number.isFinite, quiet: count, news: count, found: list(map), trouble: text }),
  finished: shape({ ...job, result: text }),
  received: map, repos: map, pulls: map, pullSince: Number.isFinite, login: value => value === null || text(value), compacted: count,
});
// inFlight names queued items: without them there would be nothing to dismiss, and the bot could never go on.
const sound = state => fits(state) && (state.inFlight || []).every(id => state.outbox?.some(item => item.id === id));
function write(file, text) {
  const temp = file + '.tmp';
  fs.writeFileSync(temp, text);
  fs.renameSync(temp, file);
}
function states(dir) {
  const file = id => path.join(dir, `${id}.json`);
  const load = id => { const state = memory(file(id)); return sound(state) ? state : { damaged: true }; };
  return {
    load,
    change(id, fn) {
      const before = load(id);
      if (before.damaged) throw Object.assign(Error('The saved state is damaged.'), { code: 'DAMAGED' });
      const after = fn(before);
      if (after === before) return before;
      fs.mkdirSync(dir, { recursive: true });
      write(file(id), JSON.stringify(after));
      return after;
    },
    // The person asked to start over: the damaged file stays beside the new one.
    restart(id, state) {
      let backup = `${file(id)}.damaged`, i = 0;
      while (fs.existsSync(backup)) backup = `${file(id)}.damaged.${++i}`;
      fs.copyFileSync(file(id), backup, fs.constants.COPYFILE_EXCL);
      write(file(id), JSON.stringify(state));
    },
    ids() { return fs.readdirSync(dir).filter(name => /^[a-z0-9][a-z0-9-]*\.json$/.test(name) && name !== 'bots.json').map(name => name.slice(0, -5)); },
  };
}
module.exports = { states, read, memory, write, count };
