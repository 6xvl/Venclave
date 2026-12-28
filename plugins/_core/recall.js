const key = Symbol.for('venclave.recall');
function register(launch) {
  globalThis[key] = launch;
  return () => { if (globalThis[key] === launch) delete globalThis[key]; };
}
function recall(args) { return globalThis[key]?.(args); }
module.exports = { register, recall };
