const fs = require('fs');
const path = require('path');
const { definePlugin } = require('../_api');

// The Blood source of textcount.wasm lies next to it, in textcount.blood.
let blood = null;
let check = null;

async function load(file) {
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(file), {});
  const e = instance.exports;
  if (e.__wasm_call_ctors) e.__wasm_call_ctors();
  // The text is written straight into the module's own memory, and freed again after the call.
  const lend = text => {
    const len = Buffer.byteLength(text, 'utf8');
    const at = e.blood_alloc(len || 1, 16) >>> 0;
    if (!at) throw new Error('out of WebAssembly memory');
    Buffer.from(e.memory.buffer, at, len).write(text, 'utf8');
    return { at, len };
  };
  const free = m => e.blood_free(m.at, m.len || 1);
  return (text, word) => {
    const t = lend(text);
    try {
      const w = lend(word);
      try { return e.count_word(t.at, t.len, w.at, w.len) >>> 0; } finally { free(w); }
    } finally { free(t); }
  };
}

function countInJs(text, word) {
  return word ? text.toLowerCase().split(word.toLowerCase()).length - 1 : 0;
}

// The first call is slower: the engine is still compiling the code. `ms` is the middle of the calls after it.
function timed(f) {
  const times = [];
  let count = 0;
  for (let i = 0; i < 16; i++) {
    const from = performance.now();
    count = f();
    times.push(Math.round((performance.now() - from) * 100) / 100);
  }
  const first = times.shift();
  return { count, first, ms: times.sort((a, b) => a - b)[7] };
}

module.exports = definePlugin({
  name: 'BloodTest',
  description: 'Test: counts a word with code written in Blood, and compares it with JavaScript.',
  defaultEnabled: false,
  async start(ctx) {
    blood = await load(path.join(ctx.pluginDir, 'textcount.wasm'));
    const text = 'Claude writes, blood counts. BLOOD in, numbers out.\n'.repeat(20000);
    check = { textKB: Math.round(text.length / 1024), blood: timed(() => blood(text, 'blood')), js: timed(() => countInJs(text, 'blood')) };
    check.same = check.blood.count === check.js.count;
  },
  stop() {
    blood = null;
    check = null;
  },
  status() {
    return { loaded: !!blood, check };
  },
  count(text, word) {
    if (!blood) throw new Error('BloodTest is off');
    return blood(text, word);
  },
});
