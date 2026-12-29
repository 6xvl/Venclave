const fs = require('fs'), path = require('path');
const ID = /^[a-z][a-z0-9-]{0,30}$/;
const text = most => v => typeof v === 'string' && !!v.trim() && v.length <= most && !/[\x00-\x1f]/.test(v);

function store(folder, lacks, unknown = () => '', kind = 'provider') {
  const file = id => path.join(folder, id + '.json');
  const read = id => {
    let record;
    try { record = JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch (e) { return e.code === 'ENOENT' ? null : { broken: 'it is not JSON' }; }
    const bad = lacks(id, record) || unknown(record);
    return bad ? { broken: bad } : record;
  };
  return {
    read,
    ids() { try { return fs.readdirSync(folder).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).filter(id => ID.test(id)); } catch (e) { return []; } },
    // A field set to undefined goes, one this version doesn't know stays.
    write(id, change) {
      const now = read(id) || {};
      if (now.broken) throw new Error(`The file of this ${kind} can't be read, so nothing was changed.`);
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

module.exports = { store, ID, text };
