const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { rewrite, plan, cleanup } = require('../plugins/Forget/rows');
const forget = word => ({ do: 'forget', words: [word] });
const restore = { do: 'restore' };
const row = JSON.stringify({ uuid: 'one', type: 'user', message: { content: 'red blue' } }) + '\n';
const extra = JSON.stringify({ uuid: 'two', type: 'user', message: { content: 'new' } }) + '\n';
if (process.argv[2] === 'interrupt') {
  const [, , , file, store, step, action] = process.argv;
  let n = 0;
  for (const key of ['renameSync', 'writeFileSync', 'rmSync', 'fsyncSync']) {
    const original = fs[key];
    fs[key] = (...args) => {
      const result = original(...args);
      if (++n === +step) process.exit(77);
      return result;
    };
  }
  rewrite(file, action === 'restore' ? restore : forget('blue'), store, () => true);
} else module.exports = (root, file, store) => {
  const read = () => fs.readFileSync(file, 'utf8');
  const reset = () => { fs.writeFileSync(file, row); fs.rmSync(store, { force: true }); };
  const edit = (input, ready = () => true) => rewrite(file, input, store, ready);
  reset();
  assert.throws(() => edit(forget('red'), () => { fs.appendFileSync(file, extra); return true; }), /changed/);
  assert.equal(read(), row + extra);
  reset();
  {
    const data = JSON.parse(row);
    data.toolUseResult = { stdout: 'red', nested: [{ stderr: 'red' }], code: 1, filePath: 'red' };
    data.parentUuid = 'red'; data.model = 'red';
    fs.writeFileSync(file, JSON.stringify(data));
    edit(forget('red'));
    assert.deepEqual(JSON.parse(read()).toolUseResult, { stdout: '…', nested: [{ stderr: '…' }], code: 1, filePath: 'red' });
    assert.equal(plan(read(), forget('red')).protectedMatches, 2);
    edit(restore); assert.deepEqual(JSON.parse(read()), data);
    const image = { type: 'image', source: { type: 'base64', data: 'red' } };
    data.message.content = [image]; data.toolUseResult = { content: [image], base64: 'red', size: 9 };
    const source = JSON.stringify(data), mark = { type: 'text', text: '…' };
    assert.equal(plan(source, forget('red')).output, source);
    const clean = JSON.parse(plan(source, { do: 'forget', ids: ['one'] }).output);
    assert.deepEqual(clean.message.content, [mark]);
    assert.deepEqual(clean.toolUseResult, { content: [mark], base64: 'red', size: 9 });
  }
  for (const action of ['forget', 'restore']) {
    for (let step = 1; step <= 40; step++) {
      reset(); edit(forget('red'));
      const child = require('node:child_process').spawnSync(process.execPath, [__filename, 'interrupt', file, store, step, action]);
      assert([0, 77].includes(child.status), child.stderr.toString());
      assert(fs.existsSync(file)); cleanup(root, root);
      edit(restore); assert.equal(read(), row);
      assert.deepEqual(fs.readdirSync(path.dirname(file)), [path.basename(file)]);
      assert.deepEqual(fs.readdirSync(root), [path.basename(path.dirname(file))]);
      if (!child.status) break;
      assert(step < 40);
    }
  }
};
