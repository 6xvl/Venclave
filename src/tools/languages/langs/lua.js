// Lua 5.4, included with Venclave (wasmoon). It can't reach the PC's files, only what the gate offers.
const path = require('path');
module.exports = { name: 'Lua', ext: 'lua', command: (file, tools) => [tools.node, path.join(__dirname, '../runners/lua.js'), file] };
