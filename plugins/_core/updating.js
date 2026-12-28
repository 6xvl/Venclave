// What Updates keeps until Claude is started again, also while its folder is loaded anew, and who else wants to hear of a change.
// Not in its folder: an update leaves a folder with changed files alone, and SettingsTab needs this.
const RUN = Symbol.for('venclave.updates');

function run() {
  const r = globalThis[RUN] || (globalThis[RUN] = { rev: 0, checked: 0, later: null, done: null, stuck: new Set() });
  r.heard ||= new Set();   // an older version of this file made it without
  return r;
}
// fn(status) is called at every change. Gives back how to end that.
function watch(fn) { run().heard.add(fn); return () => run().heard.delete(fn); }

module.exports = { run, watch };
