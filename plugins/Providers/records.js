// What the user chose in the Providers tab: one file for each provider, so a broken one takes no other with it.
// The only place that reads or writes them. Keys are not in here, see keys.js.
const { store, ID, text } = require('../_core/records');
const { address } = require('./address');
const services = require('./services');

const SHAPES = ['chat', 'responses', 'messages'];
const list = is => v => Array.isArray(v) && v.length <= 5000 && v.every(is);
const model = v => !!v && text(300)(v.id) && (v.name === undefined || text(300)(v.name));

// Everything is optional but `service` or `url`, which make it one the user added.
const FIELDS = {
  provider: v => typeof v === 'string' && ID.test(v),
  folder: v => text(1024)(v) && /^[a-z]:[\\/]/i.test(v) && !/["<>|?*]/.test(v),
  service: v => typeof v === 'string' && ID.test(v),                // one of services.js
  url: v => { try { return address(v) === v; } catch (e) { return false; } },
  name: v => typeof v === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ._+&()'-]{0,39}$/u.test(v),
  shape: v => SHAPES.includes(v),          // only when the user had to say it
  enabled: v => typeof v === 'boolean',
  discovered: v => typeof v === 'boolean',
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
  function lacks(id, record) {
    const bad = wrong(record);
    if (bad) return bad;
    if (record.folder || ['claude', 'codex'].includes(record.provider)) {
      if (!record.folder || !record.name || builtIn(id) || record.service || record.url) return 'folder';
      if (record.provider === 'claude') return /^claude-([2-9]|[1-9]\d+)$/.test(id) ? '' : 'id';
      return record.provider === 'codex' ? '' : 'provider';
    }
    return builtIn(id) || record.service || record.url ? '' : 'it has no address';
  }
  return store(folder, lacks, record => record.service && !Object.hasOwn(services, record.service) ? 'this version does not know the service ' + record.service : '');
}

module.exports = { records, SHAPES, isName: text(300) };
