const assert = require('node:assert/strict');
const { engines, chats } = require('../plugins/_core/Claude/App/engines');
let started = 0;
const start = () => { started++; };
assert.throws(() => engines({ childProcess: {} }, start, start), /no spawn/);
assert.throws(() => chats({ sessionModelSettings: { childModel: true }, applyModelByRestart: start }, start, start), /switches models/);
const native = { startProcess: start };
const undo = engines({ childProcess: { spawn: start }, native }, start, start, null, null, () => ({ attach: start }));
try {
  assert.throws(() => native.startProcess({ program: 'claude-code/bin/claude.exe', commandLine: 'claude --model claude-2:opus', environment: [] }), /Nothing started/);
  assert.equal(started, 0);
} finally { undo(); }
