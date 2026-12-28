// The plugin's side of process.js, for runners written in JavaScript. Calls wait for their answer, so plugin
// code reads top to bottom; this process has nothing else to do meanwhile.
const fs = require('fs');

const chunk = Buffer.alloc(65536);
const nap = new Int32Array(new SharedArrayBuffer(4));
const queue = [];
let rest = Buffer.alloc(0);
let next = 1;

function send(msg) {
  let out = Buffer.from(JSON.stringify(msg) + '\n');
  while (out.length) {
    try { out = out.subarray(fs.writeSync(1, out)); } catch (e) { if (e.code !== 'EAGAIN') process.exit(0); Atomics.wait(nap, 0, 0, 5); }
  }
}

function read() {
  for (;;) {
    const at = rest.indexOf(10);
    if (at >= 0) {
      const line = rest.subarray(0, at).toString('utf8');
      rest = rest.subarray(at + 1);
      if (line.trim()) return JSON.parse(line);
      continue;
    }
    let n = 0;
    try { n = fs.readSync(0, chunk); } catch (e) {
      if (e.code === 'EAGAIN') { Atomics.wait(nap, 0, 0, 10); continue; }
    }
    if (!n) process.exit(0);   // Venclave is gone
    rest = Buffer.concat([rest, chunk.subarray(0, n)]);
  }
}

function call(name, ...args) {
  const id = 'c' + next++;
  send({ id, call: name, args });
  for (;;) {
    const m = read();
    if (m.id !== id || m.event) { queue.push(m); continue; }
    if (m.error !== undefined) throw new Error(m.error);
    return m.result;
  }
}

// handle(event, data) runs for each event, one after the other, and may return an answer. "stop" is the last.
function serve(handle) {
  for (;;) {
    const m = queue.shift() || read();
    if (!m.event) continue;
    try { send({ done: m.id, result: handle(m.event, m.data) }); } catch (e) { send({ done: m.id, error: String(e && e.message || e) }); }
    if (m.event === 'stop') process.exit(0);
  }
}

module.exports = { call, serve };
