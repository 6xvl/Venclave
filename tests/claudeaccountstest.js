const fs = require('fs'), path = require('path'), assert = require('node:assert/strict');
const { engines } = require('../plugins/_core/engines');
const { accounts } = require('../plugins/Providers/claude-accounts');
const { records } = require('../plugins/Providers/records');
const home = fs.mkdtempSync(path.join(require('os').tmpdir(), 'claude-accounts-'));
const fake = path.join(home, 'fake.js');
fs.writeFileSync(fake, `const fs = require('fs'), path = require('path');
const configDirectory = process.env.CLAUDE_CONFIG_DIR;
console.log(JSON.stringify({ loggedIn: fs.existsSync(path.join(configDirectory,'yes')), configDirectory, email:'sample@example.test', secret:'not for display', names:Object.keys(process.env) }));`);
const store = records(path.join(home, 'records'), () => false);
const command = () => [process.execPath, fake];
const program = 'C:/claude-code/1/abc/claude.exe';
const args = id => ['-p', '--model', id + ':sonnet', '--output-format', 'stream-json'];
const names = ['CLAUDE_CODE_SDK_HAS_OAUTH_REFRESH', 'CLAUDE_CODE_SDK_HAS_SESSIONS_OAUTH_REFRESH', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR', 'CLAUDE_CODE_OAUTH_REFRESH_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH', 'CLAUDE_CODE_ACCOUNT_UUID', 'CLAUDE_CODE_ORGANIZATION_UUID', 'anthropic_base_url'];
const env = { PATH: process.env.PATH };
for (const name of names) Object.defineProperty(env, name, { enumerable: true, get() { throw Error('read ' + name); } });
(async () => {
  const a = accounts(home, store, command), id = a.add('Work'), r = store.read(id);
  assert.equal(id, 'claude-2'); assert.equal(r.folder, path.join(home, '.claude-2'));
  const project = path.join(r.folder, 'projects'), target = path.join(home, '.claude', 'projects');
  assert.equal(fs.realpathSync(project), fs.realpathSync(target));
  const before = fs.lstatSync(project).ino;
  assert.equal((await a.status(id)).state, 'login');
  const cp = { spawn: (file, args, opts) => ({ args, env: opts.env }) };
  const undo = engines({ childProcess: cp }, model => model.includes(':') ? model.split(':')[0] : null, () => { throw Error('gateway'); }, null, null, a.start);
  const run = id => cp.spawn(program, args(id), { env });
  assert.equal(cp.spawn(program, ['--model', 'sonnet', '--output-format', 'stream-json'], { env }).env, env);
  const known = require('../plugins/_core/known').known(path.join(home, 'known.json'));
  assert.equal(known.of(id + ':sonnet'), id);
  const advice = await require('../plugins/SmartRouter').advise('small', 'read', async () => [], {}, () => [{ id, name: 'Work', provider: 'claude' }]);
  assert.match(advice, /Work \(claude-2\): limits unknown; not selected/);
  const other = a.add('Second');
  for (const who of [id, other]) fs.writeFileSync(path.join(store.read(who).folder, 'yes'), '');
  assert.deepEqual(await a.status(id), { state: 'ready', detail: 'sample@example.test' });
  await Promise.all([id, other].map(async who => {
    assert.throws(() => run(who), /desktop login/);
    const one = accounts(home, store, command), app = { sessionQuerySpawner: { spawnSessionQuery: make => make() } };
    one.watch(app);
    const it = app.sessionQuerySpawner.spawnSessionQuery(() => one.start(who,
      [...args(who), '--input-format=stream-json', '--session-id', 's'], env), null, { model: who + ':sonnet', sessionId: 's' });
    assert.equal(it.args[2], 'sonnet'); assert.equal(it.env.CLAUDE_CONFIG_DIR, store.read(who).folder);
    const result = await require('util').promisify(require('child_process').execFile)(process.execPath, [fake], { env: it.env });
    assert(!JSON.parse(result.stdout).names.some(k => names.includes(k)));
  }));
  assert.throws(() => cp.spawn(program, [...args(id), '--input-format', 'stream-json'], { env }), /desktop login/i);
  undo();
  let checks = 0;
  const known1 = { async accountInfo() { checks++; return {email:'sample@example.test'}; } };
  const desktop = accounts(home, store, command, undefined, assert.fail), app = { sessionQuerySpawner: { spawnSessionQuery: make => make() } }, unwatched = desktop.watch(app);
  const child = {spawn(file, args, opts) {
    assert(args.includes('opus'));
    return require('child_process').spawn(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], opts);
  }};
  const port = {postMessage:assert.fail};
  const off = engines({childProcess:child,ports:[port]}, known.of, assert.fail, null, null, desktop.start);
  const launch = ['--model',id + ':opus','--input-format','stream-json','--resume','s','--settings','{}'];
  assert.throws(() => port.postMessage({type:'spawn',command:program,args:launch,env}), /desktop login/);
  assert.throws(() => child.spawn(program,launch,{env}), /desktop login/, 'an engine the app did not start for a chat does not start');
  let proc;
  app.sessionQuerySpawner.spawnSessionQuery(() => { proc = child.spawn(program,launch,{env}); return known1; }, null, { model: id + ':opus', resume: 's' });
  let text = '';
  proc.stdout.on('data', b => text += b);
  proc.stdin.write('{"type":"update_environment_variables","variables":{"CLAUDE_CODE_OAUTH_TOKEN":"fake"}}\n{"type":"user"}\n');
  await new Promise(resolve => setTimeout(resolve,500));
  proc.stdin.end(); await require('events').once(proc,'close');
  assert.equal(checks,2); assert.equal(text,'{"type":"user"}\n'); off(); unwatched();
  // A new chat: until its first message is answered the app lists it without its connection.
  const told = [];
  const first = accounts(home, store, command, undefined, text => told.push(text));
  let emails = 0;
  const spawner = { spawnSessionQuery(make, input, options) { return make({ prompt: input, options }); } };
  const unwatch = first.watch({ sessionQuerySpawner: spawner });
  const offFresh = engines({ childProcess: child, ports: [port] }, known.of, assert.fail, null, null, first.start);
  let fresher, answer = '';
  const connection = { async accountInfo() { emails++; return { email: 'sample@example.test' }; } };
  const made = spawner.spawnSessionQuery(({ options }) => {
    fresher = child.spawn(program, ['--model', options.model, '--input-format', 'stream-json', '--session-id', options.sessionId, '--settings', '{}'], { env });
    return connection;
  }, null, { model: id + ':opus', sessionId: 'new' });
  assert.equal(made, connection);
  fresher.stdout.on('data', b => answer += b);
  fresher.stdin.write('{"type":"user"}\n');
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(answer, '{"type":"user"}\n', 'the first message of a new chat gets through once its account is known');
  assert.equal(emails, 1); assert.deepEqual(told, []);
  fresher.stdin.end(); await require('events').once(fresher, 'close');
  // Two starts with the same chat number: each is judged by its own connection, whichever answers first.
  const start = (options, accountInfo) => {
    let proc;
    spawner.spawnSessionQuery(() => {
      proc = child.spawn(program, ['--model', id + ':opus', '--input-format', 'stream-json', ...options.flags, '--settings', '{}'], { env });
      return { accountInfo };
    }, null, { model: id + ':opus', ...options.ids });
    proc.got = ''; proc.stdout.on('data', b => proc.got += b); proc.stdin.on('error', () => {}); proc.closed = require('events').once(proc, 'close');
    proc.stdin.write('{"type":"user"}\n');
    return proc;
  };
  const right = async () => ({ email: 'sample@example.test' }), never = async () => { throw Error('no answer'); };
  for (const second of [{ ids: { sessionId: 'fork', resume: 'twin' }, flags: ['--session-id', 'fork', '--resume', 'twin'] }, { ids: { sessionId: 'twin' }, flags: ['--session-id', 'twin'] }]) {
    const one = start({ ids: { sessionId: 'twin' }, flags: ['--session-id', 'twin'] }, never), two = start(second, right);
    await one.closed; await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(one.got, '', 'a start whose own account is unknown sends nothing');
    assert.equal(two.got, '{"type":"user"}\n'); two.stdin.end(); await two.closed;
  }
  // A call that takes an engine started ahead of time starts none itself. Neither a later start nor one of another chat may use its connection.
  for (const [later, session] of [[true, 'other'], [true, 'spare'], [false, 'other']]) {
    const refused = new Promise(resolve => spawner.spawnSessionQuery(() => {
      const go = () => { try { child.spawn(program, ['--model', id + ':opus', '--input-format', 'stream-json', '--session-id', session, '--settings', '{}'], { env }); resolve(''); } catch (e) { resolve(e.message); } };
      if (later) setImmediate(go); else go();
      return { accountInfo: right };
    }, null, { model: id + ':opus', sessionId: 'spare' }));
    assert.match(await refused, /Cannot check the desktop login/, 'an engine nobody vouched for does not start');
  }
  assert.equal(told.length, 2);
  offFresh(); unwatch();
  const again = accounts(home, store, command);
  assert.throws(() => desktop.start(id, launch.map(x => x === 'stream-json' ? 'text' : x), env), /desktop login/);
  const guard = engines({childProcess:child}, known.of, assert.fail, null);
  assert.throws(() => child.spawn(program,launch,{env}), /Turn on Providers/); guard();
  store.remove(other);
  assert.throws(() => desktop.start(other, args(other), env), /folder/);
  assert.equal(fs.lstatSync(project).ino, before);
  fs.unlinkSync(project); fs.writeFileSync(project, 'leave me');
  assert.throws(() => again.start(id, args(id), env), /projects/); assert.equal(fs.readFileSync(project, 'utf8'), 'leave me');
  fs.renameSync(r.folder, r.folder + '-away');
  assert.throws(() => again.start(id, args(id), env), /folder/);
  assert.equal((await again.status(id)).state, 'missing');
  console.log('claudeaccountstest ok');
})().finally(() => fs.rmSync(home, { recursive: true, force: true }));
