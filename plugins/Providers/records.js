// What the user chose in the Providers tab: one file for each provider, so a broken one takes no other with it.
// The only place that reads or writes them. Keys are not in here, see keys.js.
const fs = require('fs'), path = require('path');
const { address } = require('./address');
const services = require('./services');

const ID = /^[a-z][a-z0-9-]{0,30}$/, SHAPES = ['chat', 'responses', 'messages'];
const text = most => v => typeof v === 'string' && !!v.trim() && v.length <= most && !/[\x00-\x1f]/.test(v);
const list = is => v => Array.isArray(v) && v.length <= 5000 && v.every(is);
const model = v => !!v && text(300)(v.id) && (v.name === undefined || text(300)(v.name));

// Everything is optional but `service` or `url`, which make it one the user added.
const FIELDS = {
  service: v => ID.test(v),                // one of services.js
  url: v => { try { return address(v) === v; } catch (e) { return false; } },
  name: v => typeof v === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ._+&()'-]{0,39}$/u.test(v),
  shape: v => SHAPES.includes(v),          // only when the user had to say it
  enabled: v => typeof v === 'boolean',
  hidden: list(text(300)),                 // models by the service's own names
  models: list(model),                     // added by hand
  main: text(300),                         // what its agent and @name run on
  share: v => Number.isInteger(v) && v >= 0 && v <= 100,   // for SmartRouter
  seen: v => !!v && list(model)(v.models) && FIELDS.shape(v.shape) && FIELDS.url(v.api),   // what the last good test found
};

function wrong(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return 'it is not a record';
  return Object.keys(FIELDS).find(k => record[k] !== undefined && !FIELDS[k](record[k])) || '';
}

// `builtIn(id)` says which come with Venclave: only those have an address already.
function records(folder, builtIn) {
  const lacks = (id, record) => wrong(record) || (builtIn(id) || record.service || record.url ? '' : 'it has no address');
  const file = id => path.join(folder, id + '.json');
  const read = id => {
    let record;
    try { record = JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch (e) { return e.code === 'ENOENT' ? null : { broken: 'it is not JSON' }; }
    const bad = lacks(id, record);
    if (bad) return { broken: bad };
    return record.service && !Object.hasOwn(services, record.service) ? { broken: 'this version does not know the service ' + record.service } : record;
  };
  return {
    read,
    ids() { try { return fs.readdirSync(folder).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).filter(id => ID.test(id)); } catch (e) { return []; } },
    // A field set to undefined goes, one this version doesn't know stays.
    write(id, change) {
      const now = read(id) || {};
      if (now.broken) throw new Error('The file of this provider can\'t be read, so nothing was changed.');
      const next = { ...now, ...change }, bad = !ID.test(id) ? 'id' : lacks(id, next);
      if (bad) throw new Error('Not saved: ' + bad + ' is not right.');
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(file(id) + '.new', JSON.stringify(next, null, 1));
      fs.renameSync(file(id) + '.new', file(id));
      return next;
    },
    remove(id) { if (ID.test(id)) fs.rmSync(file(id), { force: true }); },
  };
}

module.exports = { records, SHAPES, isName: text(300) };
