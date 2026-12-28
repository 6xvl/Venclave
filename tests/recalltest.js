const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { once } = require('node:events');
const { Worker } = require('node:worker_threads');
const { Store } = require('../plugins/ChatSearch/store');

const plugin = path.resolve(__dirname, '../plugins/ChatSearch');
const row = (type, content, time = 1000) => JSON.stringify({ type, timestamp: new Date(time), message: { content } }) + '\n';
const call = (id, name, input) => ({ type: 'tool_use', id, name, input });
const result = (tool_use_id, content, is_error) => ({ type: 'tool_result', tool_use_id, content, is_error });

async function main() {
  const home = fs.mkdtempSync(path.join(process.argv[2] ?? tmpdir(), 'recalltest-'));
  const root = path.join(home, 'projects'), dir = path.join(root, 'project'), db = path.join(home, 'store.db');
  const chat = '12345678-1234-1234-1234-123456789abc', chats = [chat], file = path.join(dir, chat + '.jsonl');
  const other = '12345678-1234-1234-1234-123456789abd';
  let store, worker;
  const lines = (...args) => store.calls(...args).calls;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const parallel = row('assistant', [call('read', 'Read', { file_path: 'E:\\x\\café.js' }), call('bash', 'Bash', { description: 'Run\nthe tests' })]);
    const secret = 'exampleCredentialNeverInDatabase';
    const unusual = row('assistant', [call('unknown', 'Mystery', { question: 'Choose\nthis' }),
      call('wide', 'Edit', { file_path: 'x'.repeat(500) }), call('shell', 'Bash', { command: 'npm test\nsecond line' }),
      call('agent', 'Agent', { description: 'Review ' + secret })], 2000);
    const ignored = ['api-request', 'api-request-blob'].map(type => row(type, [call(type, 'Read'), result('read', 'wrong')])).join('');
    const text = '  café 😀\r\n' + 'z'.repeat(2 ** 20) + '\n';
    const detail = [{ type: 'text', text }, { type: 'image', source: { type: 'base64', data: 'AQID' } }, { type: 'text', text: '\nfin  ' }];
    const bashResult = row('user', [result('bash', 'oops\nagain\n', true)]);
    const readResult = row('user', [result('read', detail)]);
    fs.writeFileSync(file, ignored + parallel + parallel + unusual + bashResult);
    fs.writeFileSync(path.join(dir, other + '.jsonl'), parallel + row('user', [result('read', 'other chat')]));
    store = new Store(db, root);
    await store.refresh();
    assert.equal(store.recall(chats, 'read'), null);
    assert.equal(lines(chats, { limit: 1 })[0].time, 2000);
    assert.ok(lines(chats).some(x => x.line === 'Mystery: Choose this'));
    assert.ok(lines(chats).some(x => x.line === 'Bash: npm test'));
    assert.ok(lines(chats).some(x => x.line === 'Agent: Review ' + secret));
    assert.equal(lines(chats).find(x => x.name === 'Edit').line.length, 160);
    assert.deepEqual(lines(chats).find(x => x.line.startsWith('Bash: Run')), {
      id: lines(chats).find(x => x.line.startsWith('Bash: Run')).id, name: 'Bash', time: 1000, length: 11, failed: true, line: 'Bash: Run the tests, failed',
    });
    assert.equal(lines(chats).find(x => x.name === 'Read').id, null);
    fs.appendFileSync(file, readResult);
    await store.refresh();
    assert.deepEqual(store.recall(chats, 'read'), detail);
    assert.equal(store.recall([], 'read'), null);
    assert.equal(store.recall([other], 'read'), 'other chat');
    const both = [chat, other], left = lines(chats).find(x => x.name === 'Read').id;
    const right = lines([other]).find(x => x.name === 'Read').id;
    assert.notEqual(left, right);
    assert.deepEqual(store.recall(both, left), detail);
    assert.equal(store.recall(both, right), 'other chat');
    assert.equal(store.recall(chats, right), null);
    assert.deepEqual(store.recall(both, 'read'), { ambiguous: true });
    fs.appendFileSync(path.join(dir, other + '.jsonl'), bashResult);
    await store.refresh();
    assert.equal(store.recall(both, 'bash'), 'oops\nagain\n');
    for (const end of ['', '-wal']) {
      if (fs.existsSync(db + end)) assert.ok(!fs.readFileSync(db + end).includes(secret));
    }

    store.close(); store = null;
    fs.appendFileSync(file, row('user', [result('unknown', 'late'), result('bash', 'duplicate')]));
    worker = new Worker(path.join(plugin, 'worker.js'), { workerData: { file: db, root } });
    async function ask(request) {
      const reply = once(worker, 'message'); worker.postMessage(request); return (await reply)[0];
    }
    assert.deepEqual(await ask({}), { refreshed: true });
    assert.deepEqual(await ask({ id: 1, type: 'recall', toolId: 'unknown', chats }), { id: 1, recall: 'late' });
    assert.equal((await ask({ id: 2, type: 'calls', chats })).calls.length, 6);
    const crowded = '12345678-1234-1234-1234-123456789abe', selected = [chat, other, crowded];
    const batch = Array.from({ length: 2000 }, (_, i) => row('assistant', [call(`bulk-${i}`, 'Read', { path: `file-${i}` })]));
    fs.writeFileSync(path.join(dir, crowded + '.jsonl'), row('user', 'searchneedle') + batch.join(''));
    assert.deepEqual(await ask({}), { refreshed: true });
    const first = once(worker, 'message');
    worker.postMessage({ id: 3, type: 'calls', chats: selected, limit: 2000 });
    worker.postMessage({ id: 4, text: 'searchneedle', chats: selected });
    const [searched] = await first;
    assert.equal(searched.id, 4);
    assert.equal(searched.hits.length, 1);
    const [listed] = await once(worker, 'message');
    assert.equal(listed.id, 3);
    assert.equal(listed.calls.length, 2000);
    await worker.terminate(); worker = null;
    store = new Store(db, root);
    const expected = lines(selected, { limit: 2100 });
    const paged = [];
    let before = null;
    do {
      const page = store.calls(selected, { before, limit: 1 });
      assert.equal(page.calls.length, 1);
      paged.push(...page.calls);
      before = page.before;
      assert.ok(paged.length <= expected.length);
    } while (before);
    assert.equal(paged.length, 2008);
    assert.equal(new Set(paged.map(x => x.line)).size, 2006);
    assert.deepEqual(paged, expected);
    const tied = [chat, other];
    const page = store.calls(tied, { limit: 5 });
    const next = store.calls(tied, { before: page.before });
    const otherFile = path.join(dir, other + '.jsonl');
    const recent = new Date(), older = new Date(+recent - 10000);
    const order = db => db.prepare('SELECT chat FROM files WHERE chat IN (?, ?) ORDER BY rowid').all(...tied).map(row => row.chat);
    const [firstFile, secondFile] = order(store.db).map(name => path.join(dir, name + '.jsonl'));
    fs.utimesSync(firstFile, older, older); fs.utimesSync(secondFile, recent, recent);
    const reversed = new Store(path.join(home, 'reversed.db'), root);
    try {
      await reversed.refresh();
      assert.deepEqual(order(reversed.db), order(store.db).reverse());
      assert.deepEqual(reversed.calls(tied, { before: page.before }), next);
      assert.deepEqual(reversed.recall(tied, left), detail);
      assert.equal(reversed.recall(tied, right), 'other chat');
      fs.appendFileSync(otherFile, row('assistant', [call('append', 'Read', { path: 'append' })], 3000));
      await reversed.refresh();
      assert.deepEqual(reversed.calls(tied, { before: page.before }), next);
      const oldOther = fs.readFileSync(otherFile, 'utf8');
      fs.writeFileSync(otherFile, oldOther.replace('Run', 'New'));
      assert.deepEqual(reversed.calls(tied, { before: page.before }), { calls: [], before: null, changed: true });
      await reversed.refresh();
      assert.deepEqual(reversed.calls(tied, { before: page.before }), { calls: [], before: null, changed: true });
      fs.writeFileSync(otherFile, oldOther);
    } finally { reversed.close(); }
    assert.equal(store.recall(chats, 'bash'), 'oops\nagain\n');
    const fd = fs.openSync(file, 'r+');
    try { fs.writeSync(fd, Buffer.from('Z'), 0, 1, Buffer.byteLength(ignored + parallel + parallel + unusual + bashResult) + readResult.indexOf('zzz') + 3); }
    finally { fs.closeSync(fd); }
    assert.deepEqual(store.recall(chats, 'read'), { changed: true });
    const rebuild = new Store(path.join(home, 'rebuilt.db'), root);
    try {
      await rebuild.refresh();
      const rebuilt = rebuild.calls(chats).calls.find(x => x.name === 'Read').id;
      assert.notEqual(rebuilt, left);
      assert.deepEqual(rebuild.recall(chats, left), { changed: true });
      assert.equal(rebuild.calls([other]).calls.find(x => x.name === 'Read' && x.time === 1000).id, right);
      assert.equal(rebuild.recall([other], right), 'other chat');
    } finally { rebuild.close(); }
    const callFd = fs.openSync(file, 'r+');
    try { fs.writeSync(callFd, Buffer.from('X'), 0, 1, Buffer.byteLength(ignored) + parallel.indexOf('caf')); }
    finally { fs.closeSync(callFd); }
    assert.equal(lines(chats).find(x => x.name === 'Read').line, 'Call row changed or missing');
    fs.truncateSync(file, Buffer.byteLength(parallel)); await store.refresh();
    assert.deepEqual(lines(chats), []);
    fs.writeFileSync(file, parallel + bashResult); await store.refresh();
    assert.equal(lines(chats).length, 2);
    fs.unlinkSync(file);
    assert.ok(lines(chats).every(x => x.line === 'Call row changed or missing'));
    await store.refresh();
    assert.deepEqual(lines(chats), []);
    assert.equal(store.recall(chats, 'bash'), null);
  } finally {
    if (worker) await worker.terminate();
    store?.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  console.log('ChatSearch recall checks passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
