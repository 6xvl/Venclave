// Runs a JavaScript or TypeScript plugin and gives its start() what it can do as `venclave`. Speaks the messages in
// Venclave's src\tools\languages\process.js. The plugin exports { start({ venclave }), stop() }; every call is a promise.
const fs = require('fs'), path = require('path'), Module = require('module');
const file = process.argv[2], waiting = new Map(), handlers = {}, timers = [], tools = {};
let next = 1, plugin;

const out = fs.writeSync.bind(fs, 1);
const send = m => { let b = Buffer.from(JSON.stringify(m) + '\n'); while (b.length) { try { b = b.subarray(out(b)); } catch (e) { if (e.code !== 'EAGAIN') process.exit(0); } } };
const call = (name, ...args) => new Promise((yes, no) => { const id = 'c' + next++; waiting.set(id, { yes, no }); send({ id, call: name, args }); });
for (const k of ['log', 'info', 'warn', 'error', 'debug']) console[k] = (...a) => { call('log', require('util').format(...a)); };

const venclave = {
  on: (event, fn) => { (handlers[event] ||= []).push(fn); },
  every: (seconds, fn) => call('every', seconds, timers.push(fn) - 1),
  tool: (name, description, takes, fn) => { tools[name] = fn; return call('tool', name, description, takes); },
};
for (const c of ['log', 'get', 'set', 'setting', 'notify', 'theme']) venclave[c] = (...a) => call(c, ...a);

function load() {
  if (path.extname(file) !== '.ts') return require(file);
  const m = new Module(file);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  process.removeAllListeners('warning');
  m._compile(Module.stripTypeScriptTypes(fs.readFileSync(file, 'utf8'), { mode: 'transform' }), file);
  return m.exports;
}

async function handle(event, data) {
  if (event === 'start') { plugin = load(); await plugin.start?.({ venclave, pluginDir: path.dirname(file) }); return; }
  if (event === 'stop') { await plugin?.stop?.(); return; }
  if (event === 'timer') { await timers[data](); return; }
  if (event === 'tool') return tools[data.name](data.input);
  let answer;
  for (const fn of handlers[event] || []) {
    const a = await fn(data);
    if (event === 'before' && typeof a === 'string' && a) return a;   // a no is a no
    if (event === 'before' && a?.input) data.input = a.input;
    if (event === 'message' && typeof a === 'string') data.text = a;
    if (a) answer = a;
  }
  return answer;
}

let rest = '', line = Promise.resolve();
process.stdin.setEncoding('utf8').on('data', d => {
  const lines = (rest + d).split('\n');
  rest = lines.pop();
  for (const l of lines) {
    if (!l.trim()) continue;
    const m = JSON.parse(l);
    if (!m.event) { const w = waiting.get(m.id); waiting.delete(m.id); if (w) m.error === undefined ? w.yes(m.result) : w.no(new Error(m.error)); continue; }
    line = line.then(async () => {
      try { send({ done: m.id, result: await handle(m.event, m.data) }); } catch (e) { send({ done: m.id, error: String(e && e.message || e) }); }
      if (m.event === 'stop') process.exit(0);
    });
  }
}).on('end', () => process.exit(0));
