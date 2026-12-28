// Runs a WebAssembly plugin. It may export start, page, timer(id), answer(id) and stop, and can import one function:
//   env.venclave(name, nameLength, a, aLength, b, bLength, out, outSize) -> length of the answer, or -1 for an error
// Two names are answered right here, for events that carry data or want an answer:
//   event(path)   what the event is about: "input.command" for one part, "" for all of it as JSON
//   reply(text)   the plugin's answer
// notice(json, id) shows a notice, see calls.js; event("button") is what was pressed when `answer` runs.
// tool(name, "description\nsides: number, note: text") adds a tool; the export `tool` runs it.
// All texts are UTF-8 in the module's own memory. An answer longer than outSize is cut; its full length is returned.
const fs = require('fs');
const { call, serve } = require('./line');

(async () => {
  const module = await WebAssembly.compile(fs.readFileSync(process.argv[2]));
  let memory = null;
  let exports = null;
  let about = null;
  let reply;
  const get = (at, n) => Buffer.from(memory.buffer, at >>> 0, n >>> 0).toString('utf8');
  const imports = {
    env: {
      venclave(n, nl, a, al, b, bl, out, size) {
        const name = get(n, nl);
        const first = get(a, al);
        const second = get(b, bl);
        const [description, takes = ''] = second.split('\n');
        let answer;
        try {
          const args = name === 'tool' ? [first, description, Object.fromEntries(takes.split(',').filter(t => t.trim()).map(t => t.split(':').map(x => x.trim())))] : name === 'every' ? [Number(first), Number(second)] : name === 'notice' ? [JSON.parse(first), Number(second)] : name === 'set' ? [first, second] : [first];
          if (name === 'event') answer = first.split('.').filter(Boolean).reduce((v, k) => v === null || v === undefined ? v : v[k], about);
          else if (name === 'reply') reply = first;
          else answer = call(name, ...args);
        } catch (e) { call('log', name + ': ' + e.message); return -1; }
        const bytes = Buffer.from(answer === null || answer === undefined ? '' : typeof answer === 'string' ? answer : JSON.stringify(answer));
        bytes.copy(Buffer.from(memory.buffer, out >>> 0, size >>> 0));
        return bytes.length;
      },
    },
  };
  // Compilers for WASI expect a system. This one has no files, no network and no environment.
  let wasi = null;
  if (WebAssembly.Module.imports(module).some(i => i.module === 'wasi_snapshot_preview1')) {
    process.removeAllListeners('warning');
    wasi = new (require('node:wasi').WASI)({ version: 'preview1', stdin: 2, stdout: 2, stderr: 2 });
    imports.wasi_snapshot_preview1 = wasi.wasiImport;
  }
  const instance = await WebAssembly.instantiate(module, imports);
  exports = instance.exports;
  memory = exports.memory;
  if (exports.__wasm_call_ctors) exports.__wasm_call_ctors();
  else if (wasi && exports._initialize) wasi.initialize(instance);
  serve((event, data) => {
    about = data;
    reply = undefined;
    if (typeof exports[event] === 'function') exports[event](event === 'answer' ? data.id : typeof data === 'number' ? data : 0);
    return reply;
  });
})().catch(e => { console.error(e && e.message || e); process.exit(1); });
