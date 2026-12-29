// Starts Venclave's own part anew while Claude runs, so that an update needs no restart. Every plugin is stopped as if it was
// turned off, the files that wait are put in place by the stand-in that is there (see swap.js), and the new host starts the
// plugins. If the new one doesn't come up, its files are taken back, and the old one, which is still in memory, starts them again.
const fs = require('fs'), path = require('path');
const swap = require('./swap');

const empty = async host => {
  clearInterval(host._watchTimer);
  host._watchStarted = false;
  while (host._chains.size) await Promise.all(host._chains.values());   // what it is doing right now
  await Promise.all([...host.entries.keys()].map(name => host._alone(name, () => host._end(name))));
};

module.exports = async function renew(root) {
  const old = globalThis.__claudePlugins, job = swap.waiting(root), ours = ['tools', 'plugins'].map(name => path.join(root, name) + path.sep);
  const forget = () => { for (const file of Object.keys(require.cache)) if (ours.some(folder => file.startsWith(folder))) delete require.cache[file]; };
  const back = () => { for (const _ of swap.back(job, job.steps)); };
  if (!swap.hostWaits(root)) { back(); throw new Error('A downloaded file is gone, so everything is as it was.'); }
  await empty(old);
  delete globalThis.__claudePlugins;
  forget();
  try {
    await new Function('require', '__venclaveRoot', fs.readFileSync(path.join(root, 'tools', 'plugin-host.js'), 'utf8'))(require, root);
    if (!globalThis.__claudePlugins?.entries.get('Updates')?.started) throw new Error('its plugins did not start');
  } catch (e) {
    if (globalThis.__claudePlugins) await empty(globalThis.__claudePlugins).catch(() => {});
    globalThis.__claudePlugins = old;
    try { swap.guardBack(job); back(); }
    finally { forget(); await old.sync(); old._startWatch(); }
    throw e;
  }
  if (swap.hostWaits(root)) throw new Error('A file could not be put in place, so everything is as it was.');
};
