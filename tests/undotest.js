const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { restore, read } = require('../plugins/Undo/files');

const root = fs.mkdtempSync(path.join(process.env.UNDO_TEST_TEMP || os.tmpdir(), 'venclave-undo-'));
const parent = fs.realpathSync.native(root);
const file = path.join(parent, 'target');
const bytes = text => Buffer.from(text);
const writeElsewhere = () => execFileSync(process.execPath, ['-e', 'require("node:fs").writeFileSync(process.argv[1], "concurrent")', file]);
try {
  fs.writeFileSync(file, 'edit');
  if (process.platform === 'win32') {
    const held = fs.openSync(file, 'r+');
    let report;
    try {
      report = JSON.parse(execFileSync(process.execPath, ['-e', `
        const fs = require('node:fs');
        const { restore } = require(process.argv[1]);
        const file = process.argv[2];
        let lock, refusal;
        try { fs.closeSync(fs.openSync(file, 0x10000000)); } catch (error) { lock = error.code; }
        try { restore(file, Buffer.from('edit'), Buffer.from('old'), process.argv[3], () => {}); }
        catch (error) { refusal = error.message; }
        console.log(JSON.stringify({ lock, refusal }));
      `, require.resolve('../plugins/Undo/files'), file, parent]));
      fs.writeSync(held, 'late', 0, 'utf8');
    } finally { fs.closeSync(held); }
    report.lateWrite = read(file).equals(bytes('late'));
    fs.writeFileSync(file, 'edit');
    fs.chmodSync(file, 0o444);
    try { restore(file, bytes('edit'), bytes('old'), parent, () => {}); }
    catch (error) { report.readOnly = error.message; }
    finally { fs.chmodSync(file, 0o666); }
    assert.deepEqual(report, { lock: 'EBUSY', refusal: 'open in another program', lateWrite: true, readOnly: 'read-only file' });
    assert.deepEqual(fs.readdirSync(parent), ['target']);
    console.log('Exclusive open and read-only tests passed', process.versions.electron || process.version);
  }
  if (process.platform === 'win32') {
    const data = path.join(parent, 'data');
    fs.mkdirSync(data);
    const save = () => {
      fs.writeFileSync(path.join(data, 'redo'), 'edit', { flush: true });
      return data;
    };
    const open = fs.openSync, unlink = fs.unlinkSync;
    let blocked = false;
    const compete = name => {
      try {
        execFileSync(process.execPath, ['-e', 'require("fs").openSync(process.argv[1], "r+")', name], { stdio: 'ignore' });
      } catch { blocked = true; }
    };
    fs.openSync = (name, flags, ...args) => {
      const fd = open(name, flags, ...args);
      if (flags === 0x10000040) compete(name);
      return fd;
    };
    fs.unlinkSync = name => {
      if (path.basename(name) === 'previous') compete(name);
      return unlink(name);
    };
    try { restore(file, bytes('edit'), bytes('old'), parent, save); }
    finally { fs.openSync = open; fs.unlinkSync = unlink; }
    assert(blocked, 'another process could reopen the displaced file before deletion');
    fs.writeFileSync(file, 'edit');
    for (const busy of [true, false]) {
      let held;
      fs.openSync = (name, flags, ...args) => {
        if (flags === 0x10000040) {
          if (busy) held = open(name, 'r+');
          else fs.writeFileSync(name, 'late');
        }
        return open(name, flags, ...args);
      };
      let result;
      try { result = restore(file, bytes('edit'), bytes('old'), parent, save); }
      finally {
        fs.openSync = open;
        if (held !== undefined) fs.closeSync(held);
      }
      assert.match(result.warning, busy ? /open in another program/ : /conflict copy saved/);
      assert.deepEqual(read(result.moved), bytes(busy ? 'edit' : 'late'));
      if (!busy) {
        assert.equal(path.dirname(result.moved), data);
        fs.unlinkSync(result.moved);
      }
      fs.writeFileSync(file, 'edit');
    }
    const child = require('node:child_process').spawnSync(process.execPath, ['-e', `
      const fs = require('fs'), path = require('path');
      const [modulePath, file, parent, data] = process.argv.slice(1);
      const open = fs.openSync;
      fs.openSync = (name, flags, ...args) => {
        if (flags === 0x10000040) fs.writeFileSync(name, 'late');
        const fd = open(name, flags, ...args);
        if (flags === 0x10000040) process.exit(77);
        return fd;
      };
      require(modulePath).restore(file, Buffer.from('edit'), Buffer.from('old'), parent, () => {
        fs.writeFileSync(path.join(data, 'redo'), 'edit', { flush: true });
        return data;
      });
    `, require.resolve('../plugins/Undo/files'), file, parent, data]);
    assert.equal(child.status, 77);
    const copies = fs.readdirSync(data).map(name => fs.readFileSync(path.join(data, name), 'utf8'));
    assert(copies.includes('edit') && copies.includes('late'));
    assert.deepEqual(read(file), bytes('old'));
    fs.writeFileSync(file, 'edit');
    console.log('Exclusive deletion, busy, conflict and crash checks passed');
  }
  assert.throws(() => restore(file, bytes('edit'), bytes('old'), parent, writeElsewhere), /changed while undo/);
  assert.deepEqual(read(file), bytes('concurrent'));
  const before = fs.readdirSync(parent);
  restore(file, bytes('concurrent'), bytes('old'), parent, () => {});
  assert.deepEqual(read(file), bytes('old'));
  restore(file, bytes('old'), bytes('concurrent'), parent, () => {});
  assert.deepEqual(fs.readdirSync(parent), before);
  assert.deepEqual(read(file), bytes('concurrent'));
  restore(file, bytes('concurrent'), null, parent, () => {});
  assert.equal(read(file), null);
  assert.throws(() => restore(file, null, bytes('old'), parent, writeElsewhere), { code: 'EEXIST' });
  assert.deepEqual(read(file), bytes('concurrent'));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log('Undo file replacement tests passed');

const { open } = require('../plugins/Undo/server');
const { attach } = require('../plugins/Undo/engine');
async function exercise(home) {
  const session = crypto.randomUUID(), other = crypto.randomUUID();
  const data = path.join(home, 'data'), cwd = fs.realpathSync.native(home);
  const history = path.join(home, 'file-history', session), project = path.join(home, 'projects', 'test');
  for (const folder of [history, project]) fs.mkdirSync(folder, { recursive: true });
  const transcript = path.join(project, session + '.jsonl');
  const rows = [];
  const save = () => fs.writeFileSync(transcript, rows.map(r => JSON.stringify(r)).join('\n'));
  const add = (type, content, extra) => rows.push({ type, sessionId: session, cwd, message: { content }, ...extra });
  function edit(name, tool, result) {
    const filePath = path.join(cwd, name), id = crypto.randomUUID();
    add('assistant', [{ type: 'tool_use', id, name: tool, input: { file_path: filePath } }]);
    add('user', [{ type: 'tool_result', tool_use_id: id }], { toolUseResult: { filePath, ...result } });
  }
  const sessions = () => new Map([[1, { cliSessionId: session }]]);
  const bridge = await open(sessions, home, data);
  const env = bridge.env(session);
  const auth = env.VENCLAVE_UNDO_TOKEN;
  const request = (query, id = session, token = auth) => fetch(`http://127.0.0.1:${env.VENCLAVE_UNDO_PORT}/undo?session=${id}&${query}`, {
    method: 'POST', headers: { authorization: `Bearer ${token}` },
  });
  const run = async query => (await request(query)).text();
  const a = path.join(cwd, 'existing'), b = path.join(cwd, 'made'), c = path.join(cwd, 'deleted');
  try {
    const command = 'C:\\claude-code\\test\\claude.exe', args = ['stream-json', '--resume', session];
    const childProcess = { spawn: (...a) => a }, port = { postMessage: m => m }, native = { startProcess: s => s };
    const off = attach({ childProcess, ports: [port], native }, 'Undo folder', bridge.env);
    assert.equal(childProcess.spawn(command, args, { env: {} })[2].env.VENCLAVE_UNDO_TOKEN, auth);
    assert.equal(port.postMessage({ type: 'spawn', command, args, env: {} }).env.VENCLAVE_UNDO_TOKEN, auth);
    const start = native.startProcess({ program: command, commandLine: `"${command}" stream-json --session-id=${session}`, environment: [] });
    assert(start.environment.includes(`VENCLAVE_UNDO_TOKEN=${auth}`));
    assert.match(start.commandLine, /--plugin-dir "Undo folder"/);
    off();
    assert.equal(childProcess.spawn(command, args)[1], args);
    assert.equal((await request('', other)).status, 404);
    assert.equal((await request('', other, bridge.env(other).VENCLAVE_UNDO_TOKEN)).status, 404);
    assert.equal((await request('', session, '0'.repeat(64))).status, 404);
    const reminder = '<system-reminder>context</system-reminder>\n';
    const timestamp = '2026-12-28T12:00:00.000Z';
    for (const source of [{ promptSource: 'sdk' }, { origin: { kind: 'human' } }, { origin: { kind: 'user' } }, {}]) {
      for (const name of ['first', 'middle', 'last']) {
        add('user', { first: name, middle: reminder, last: '<task-notification>typed</task-notification>' }[name], { uuid: name, ...source });
        rows.push({ type: 'file-history-snapshot', messageId: name, snapshot: {
          trackedFileBackups: { [name]: { backupFileName: null, realParentDir: cwd } }
        } });
        edit(name, 'Write', { type: 'create', originalFile: null, content: name });
        fs.writeFileSync(path.join(cwd, name), name);
      }
      save();
      for (const back of [1, 2, 3]) {
        const preview = await run(`back=${back}`);
        for (const [i, name] of ['last', 'middle', 'first'].entries()) {
          assert.equal(preview.includes(path.join(cwd, name)), i < back, `back ${back}: ${name}`);
        }
      }
      rows.length = 0;
    }
    add('user', reminder + reminder + 'private request', { uuid: 'one', timestamp }); save();
    assert.match(await run(''), /No file checkpoint/);
    const backup = backupFileName => ({ backupFileName, realParentDir: cwd });
    const trackedFileBackups = { existing: backup('a@v1'), made: backup(null), deleted: backup('c@v1') };
    const snap = messageId => rows.push({ type: 'file-history-snapshot', messageId, snapshot: { trackedFileBackups } });
    rows.push({ type: 'file-history-snapshot', messageId: 'one', snapshot: { trackedFileBackups: {} } });
    for (const [trackingPath, backup] of Object.entries(trackedFileBackups)) {
      rows.push({ type: 'file-history-delta', messageId: crypto.randomUUID(), snapshotMessageId: 'one', trackingPath, backup });
    }
    fs.writeFileSync(path.join(history, 'a@v1'), 'first\r\nold');
    fs.writeFileSync(path.join(history, 'c@v1'), 'gone');
    edit('existing', 'Edit', { originalFile: 'first\nold', oldString: 'old', newString: 'new' });
    add('user', [{ type: 'text', text: reminder }, { type: 'text', text: '<task-notification>done</task-notification>' }], { origin: { kind: 'task-notification' }, promptSource: 'system' });
    add('user', reminder, { promptSource: 'system' });
    add('user', 'peer', { origin: { kind: 'peer' }, isMeta: true });
    edit('made', 'Write', { type: 'create', originalFile: null, content: 'created' });
    edit('deleted', 'Delete', { type: 'delete', originalFile: 'gone' });
    fs.writeFileSync(a, 'first\nnew'); fs.writeFileSync(b, 'created'); save();
    assert.match(await run(''), /Refused .*existing/);
    fs.writeFileSync(a, 'first\r\nnew');
    add('user', '<task-notification>done</task-notification>', { origin: { kind: 'task-notification' }, promptSource: 'system' });
    add('user', 'undo', { uuid: 'two' }); snap('two'); save();
    const preview = await run('');
    assert(preview.includes(timestamp) && !preview.includes('private request'));
    assert.match(await run('back=2'), /No file checkpoint/);
    assert.match(preview, /existing \+1 -1/); assert.match(preview, /made \+0 -1/); assert.match(preview, /deleted \+1 -0/);
    assert(!fs.existsSync(data)); assert.equal(read(c), null);
    fs.writeFileSync(b, 'user');
    const apply = await run('back=1&apply=true');
    assert.match(apply, /Refused .*made/); assert.match(apply, /Read these files again/);
    assert.deepEqual(read(a), bytes('first\r\nold')); assert.deepEqual(read(b), bytes('user')); assert.deepEqual(read(c), bytes('gone'));
    fs.writeFileSync(a, 'later'); assert.match(await run('redo=true'), /changed since undo/);
    fs.writeFileSync(a, 'first\r\nold');
    assert.match(await run('apply=true&redo=true'), /Restored/);
    assert.deepEqual(read(a), bytes('first\r\nnew')); assert.equal(read(c), null);
    fs.writeFileSync(b, 'created');
    assert.match(await run('back=1&apply=true'), /Restored .*made/); assert.equal(read(b), null);
    await run('apply=true&redo=true'); assert.deepEqual(read(b), bytes('created'));
    const normal = rows.slice();
    const outside = path.join(cwd, 'outside');
    const listing = fs.readdirSync(cwd);
    add('user', 'outside project', { uuid: 'three', cwd: project });
    rows.push({ type: 'file-history-snapshot', messageId: 'three', snapshot: { trackedFileBackups: { [outside]: backup(null) } } });
    edit('outside', 'Write', { type: 'create', originalFile: null, content: 'outside' });
    fs.writeFileSync(outside, 'outside'); save();
    assert.match(await run('apply=true'), /Restored .*outside/);
    assert.deepEqual(fs.readdirSync(cwd), listing);
    assert.match(await run('redo=true&apply=true'), /Restored .*outside/);
    assert.deepEqual(read(outside), bytes('outside'));
    rows.splice(0, rows.length, ...normal);
    const userVersion = 'first\r\npersonal';
    fs.writeFileSync(path.join(history, 'a@v2'), userVersion);
    rows.at(-1).snapshot = { trackedFileBackups: { existing: backup('a@v2'), orphan: backup(null) } };
    edit('existing', 'Edit', { originalFile: 'first\npersonal', oldString: 'personal', newString: 'last' });
    fs.writeFileSync(a, 'first\r\nlast'); save();
    assert.match(await run('back=2'), /Would restore .*made/);
    const gap = await run('back=2');
    const short = await run('');
    const result = rows.at(-1).toolUseResult;
    result.filePath = 'existing'; save();
    const relative = await run('');
    assert.deepEqual({ gap: /Refused .*existing.*between.*back: 1 would work/.test(gap),
      snapshotOnly: /Refused .*orphan/.test(short), relative: /Refused .*existing/.test(relative) },
      { gap: true, snapshotOnly: true, relative: true });
    result.filePath = a; save();
    assert.match(await run('apply=true&back=2'), /Refused .*existing/);
    assert.deepEqual(read(a), bytes('first\r\nlast'));
    assert.match(await run('apply=true'), /Restored .*existing/);
    assert.deepEqual(read(a), bytes(userVersion));
    rows.splice(0, rows.length, ...normal);
    rows.at(-1).snapshot = { trackedFileBackups }; save();
    fs.writeFileSync(a, 'first\r\nnew'); fs.writeFileSync(b, 'created'); fs.rmSync(c, { force: true });
    for (let i = 0; i < 6; i++) {
      assert.match(await run('back=1&apply=true'), /Restored .*made/);
      fs.writeFileSync(b, 'created');
    }
    assert.equal(fs.readdirSync(path.join(data, session)).filter(name => name.endsWith('.json')).length, 5);
    bridge.close();
    assert.equal((await request('')).status, 404);
    const reopened = await open(sessions, home, data);
    try {
      assert.deepEqual(reopened.env(session), env);
      assert.match(await run('redo=true'), /changed since undo/);
    } finally { reopened.close(); }
  } finally { bridge.close(); }
}
const temp = fs.mkdtempSync(path.join(process.env.UNDO_TEST_TEMP || os.tmpdir(), 'undo-server-'));
exercise(temp).finally(() => fs.rmSync(temp, { recursive: true, force: true })).then(() => console.log('Undo bridge and checkpoint tests passed'));
