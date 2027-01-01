// A chat on a further Claude account starts whatever plugin was switched on last, and only while Providers is on.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { engines } = require('../plugins/_core/Claude/App/engines');
const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'accountorder-')), guide = path.join(root, 'guide'), agents = path.join(root, 'agents');
for (const folder of [guide, agents]) { fs.mkdirSync(path.join(folder, '.claude-plugin'), { recursive: true }); fs.writeFileSync(path.join(folder, '.claude-plugin', 'plugin.json'), '{}'); }
const program = 'C:/claude-code/1/abc/claude.exe', args = ['--model', 'claude-2:opus', '--input-format', 'stream-json', '--session-id', 's'];
const orders = list => list.length < 2 ? [list] : list.flatMap((x, i) => orders(list.toSpliced(i, 1)).map(rest => [x, ...rest]));
try {
  for (const native of [false, true]) for (const order of orders(['providers', 'guide', 'guard'])) for (const on of [true, false]) {
    let got, asked = 0;
    const end = a => { got = a; return { pid: 1 }; };
    const childProcess = { spawn: (file, a) => end(a) }, desktop = { startProcess: spec => end(spec.commandLine.split(' ').slice(1)) };
    const kinds = {
      providers: () => engines({ childProcess, native: desktop }, () => 'claude-2', () => assert.fail('no router'), agents, undefined, (id, a) => { asked++; assert.equal(id, 'claude-2'); return { args: a.map(x => x.replace('claude-2:', '')), env: { CLEAN: '1' }, attach() {} }; }),
      guide: () => engines({ childProcess, native: desktop }, () => null, null, guide),
      guard: () => engines({ childProcess, native: desktop }, () => 'claude-2', () => ({ ANTHROPIC_AUTH_TOKEN: 'x' }), null),
    };
    const off = order.filter(k => on || k !== 'providers').map(k => kinds[k]());
    const go = () => native ? desktop.startProcess({ program, commandLine: [program, ...args].join(' '), environment: [] }, () => {}) : childProcess.spawn(program, args, { env: {} });
    if (on) {
      go(); assert.equal(asked, 1, order.join()); assert(got.includes('opus') && !got.includes('claude-2:opus'), order.join());
      for (const folder of [guide, agents]) assert(got.join(' ').includes(native ? path.basename(folder) : folder), `${order}: the tools in ${path.basename(folder)} are there`);
    } else { assert.throws(go, /Turn on Providers/, order.join()); assert.equal(got, undefined); }
    off.reverse().forEach(f => f());
  }
  console.log('accountordertest ok');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
