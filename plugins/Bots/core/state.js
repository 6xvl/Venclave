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
  active: both(shape({ id: text, job: text, time: Number.isFinite }), has('id', 'job', 'time')),
  thread: list(both(shape({ job: text, why: text, time: Number.isFinite, result: text, session: text, note: text }), has('job', 'result'))),
  stats: shape({ last: Number.isFinite, quiet: count, news: count, found: list(map), trouble: text }),
  finished: shape({ ...job, result: text }),
  received: map, repos: map, pulls: map, pullSince: Number.isFinite, login: value => value === null || text(value), compacted: count,
});
// inFlight names queued items: without them there would be nothing to dismiss, and the bot could never go on.
const sound = state => fits(state) && (state.inFlight || []).every(id => state.outbox?.some(item => item.id === id));
function write(file, text) {
  const temp = file + '.tmp';
  fs.writeFileSync(temp, text, { flush: true });
  fs.renameSync(temp, file);
}
function states(dir) {
  const home = id => path.join(dir, id);
  const file = id => path.join(home(id), 'state.json');
  const settings = id => path.join(home(id), 'settings.json');
  const history = id => path.join(home(id), 'history.jsonl');
  // ids.json may already be the paid-start state of a legacy bot called Ids.
  const prior = path.join(dir, 'ids.json');
  const catalog = fs.existsSync(prior) && read(prior).trimStart().startsWith('[') ? prior : path.join(dir, '.ids.json');
  const legacy = path.join(dir, 'bots.json');
  const valid = id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(id) && id !== 'bots';
  function ensure(id) {
    if (!valid(id)) throw Error();
    fs.mkdirSync(home(id), { recursive: true });
    if (fs.realpathSync(home(id)) !== path.join(fs.realpathSync(dir), id)) throw Error();
  }
  function save(list) {
    for (const bot of list) {
      ensure(bot.id);
      const text = JSON.stringify(bot, null, 2);
      if (read(settings(bot.id), '') !== text) write(settings(bot.id), text);
    }
    write(catalog, JSON.stringify(list.map(b => b.id)));
  }
  function append(id, turn) {
    fs.appendFileSync(history(id), '\n' + JSON.stringify(turn) + '\n', { flush: true });
  }
  function tail(id) {
    if (!fs.existsSync(history(id))) return [];
    const fd = fs.openSync(history(id), 'r');
    try {
      const size = fs.fstatSync(fd).size, buf = Buffer.alloc(Math.min(size, 1024 * 1024));
      fs.readSync(fd, buf, 0, buf.length, size - buf.length);
      const rows = [];
      for (const line of buf.toString().split('\n').slice(size > buf.length ? 1 : 0)) {
        if (line) try { const row = JSON.parse(line); if (text(row.job) && text(row.result)) rows.push(row); } catch {}
      }
      return rows.slice(-50);
    } finally { fs.closeSync(fd); }
  }
  function configs() {
    if (fs.existsSync(catalog)) return JSON.parse(read(catalog)).map(id => {
      ensure(id);
      const bot = JSON.parse(read(settings(id)));
      if (bot.id !== id) throw Error();
      return bot;
    });
    const old = JSON.parse(read(legacy, '[]'));
    for (const { id } of old) {
      ensure(id);
      for (const [suffix, name] of [['json','state.json'], ['memory','memory'], ['log.jsonl','events.jsonl'], ['work','work'], ['code','code']]) {
        const source = path.join(dir, `${id}.${suffix}`);
        if (fs.existsSync(source) && suffix === 'json') write(file(id), fs.readFileSync(source));
        else if (fs.existsSync(source)) fs.cpSync(source, path.join(home(id), name), { recursive: true, filter: file => !/private/i.test(file) && !fs.lstatSync(file).isSymbolicLink() });
      }
      const state = load(id);
      if (!state.damaged) {
        const rows = state.thread || (state.finished?.result ? [{ job: '', result: state.finished.result }] : []);
        write(history(id), rows.map(row => JSON.stringify({ ...row, outside: true })).join('\n') + '\n');
        delete state.thread;
        write(file(id), JSON.stringify(state));
      }
    }
    return old;
  }
  const load = id => { const state = memory(file(id)); return sound(state) ? state : { damaged: true }; };
  return {
    load, configs, save, home, tail, append,
    catalog: fs.existsSync(catalog) ? catalog : legacy,
    memory: id => path.join(home(id), 'memory'),
    code: id => path.join(home(id), 'code'),
    diary(id) { ensure(id); return path.join(home(id), 'events.jsonl'); },
    remove(id) { fs.rmSync(home(id), { recursive: true, force: true }); },
    change(id, fn) {
      const before = load(id);
      if (before.damaged) throw Object.assign(Error('The saved state is damaged.'), { code: 'DAMAGED' });
      const after = fn(before);
      if (after === before) return before;
      ensure(id);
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
    ids() { return fs.readdirSync(dir).filter(id => valid(id) && fs.existsSync(file(id))); },
  };
}
module.exports = { states, read, memory, write, count };
