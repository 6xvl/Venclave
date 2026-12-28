// WebAssembly from any compiler. It can't reach the PC, only what the gate offers.
const path = require('path');
module.exports = { name: 'WebAssembly', ext: 'wasm', compiled: true, command: (file, tools) => [tools.node, path.join(__dirname, '../runners/wasm.js'), file] };
