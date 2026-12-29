// A further Claude account's own login, made with `claude setup-token` and handed to its engine at the start. Only then does the
// engine ask the app for a separate Remote Control login. Windows encrypts it for this user, on top of the locked key folder.
const { binding } = require('./keys');

function handed(keys, records, safe) {
  const place = id => { const r = records.read(id); return r?.provider === 'claude' && r.folder ? binding(id, r.folder) : ''; };
  return {
    get(id) {
      try { const kept = keys.get(id, place(id)); return kept ? safe.decryptString(Buffer.from(kept, 'base64')) : ''; } catch { return ''; }
    },
    async set(id, login) {
      const text = String(login).replace(/\s+/g, '');   // the console breaks the long line
      if (!/^sk-ant-oat\d\d-[\w-]{20,400}$/.test(text)) throw Error('This is not what setup-token gives. It starts with sk-ant-oat.');
      if (!safe?.isEncryptionAvailable?.()) throw Error('Windows can\'t encrypt it now, so it was not saved.');
      await keys.set(id, safe.encryptString(text).toString('base64'), place(id));
    },
  };
}
module.exports = { handed };
