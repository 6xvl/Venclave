const fs = require('fs'), path = require('path'), assert = require('node:assert/strict');
const { engines } = require('../plugins/_core/Claude/App/engines');
const { accounts } = require('../plugins/Providers/claude-accounts');
const { records } = require('../plugins/Providers/records');
const home = fs.mkdtempSync(path.join(require('os').tmpdir(), 'claude-accounts-'));
const cwd = path.join(home,'repo','nested');
fs.mkdirSync(cwd,{recursive:true}); fs.mkdirSync(path.join(home,'repo','.git'));
const subscription = {apiProvider:'firstParty',subscriptionType:'pro'};
const fake = path.join(home, 'fake.js');
fs.writeFileSync(fake, `const fs = require('fs'), path = require('path');
const {CLAUDE_CONFIG_DIR:configDirectory, CLAUDE_SECURESTORAGE_CONFIG_DIR:secure} = process.env;
if (secure && process.argv.includes('auth') && path.basename(process.cwd())!=='nested') process.exit(1);
const mode = secure && fs.existsSync(path.join(secure,'mode')) && fs.readFileSync(path.join(secure,'mode'),'utf8');
console.log(JSON.stringify({ loggedIn: !configDirectory || fs.existsSync(path.join(configDirectory,'yes')), configDirectory,
  orgId: configDirectory || fs.existsSync(${JSON.stringify(path.join(home,'label'))}) ? 'second' : 'first', authMethod:'claude.ai', storedLoginOrganizationUuid: configDirectory ? 'second' : !secure || mode==='ignored' ? 'first' : mode==='missing' ? undefined : mode || 'second',
  email:'sample@example.test', secret:'not for display', names:Object.keys(process.env) }));`);
const store = records(path.join(home, 'records'), () => false);
const command = file => [file && file !== program ? 'missing' : process.execPath, fake];
const program = 'C:/claude-code/1/abc/claude.exe';
const args = id => ['-p', '--model', id + ':sonnet', '--output-format', 'stream-json'];
const names = ['CLAUDE_CODE_SDK_HAS_OAUTH_REFRESH', 'CLAUDE_CODE_SDK_HAS_SESSIONS_OAUTH_REFRESH', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR', 'CLAUDE_CODE_OAUTH_REFRESH_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH', 'CLAUDE_CODE_ACCOUNT_UUID', 'CLAUDE_CODE_ORGANIZATION_UUID', 'anthropic_base_url'];
const env = { PATH: process.env.PATH };
for (const name of names) Object.defineProperty(env, name, { enumerable: true, get() { throw Error('read ' + name); } });
(async () => {
  const a = accounts(home, store, command), id = a.add('Work'), r = store.read(id);
  assert.equal(id, 'claude-2'); assert.equal(r.folder, path.join(home, '.claude-2'));
  assert.deepEqual(fs.readdirSync(r.folder), []);
  const normal = path.join(home,'.claude'); fs.mkdirSync(normal);
  assert.equal((await a.status(id)).state, 'login');
  const project = path.join(home,'repo','.claude'); fs.mkdirSync(project);
  const user = path.join(normal,'settings.json'), shared = path.join(project,'settings.json'), local = path.join(project,'settings.local.json');
  const innocent = {includeCoAuthoredBy:true,keybindings:{},spinnerTipsOverride:{},enabledPlugins:{PROVIDERS:true},env:{MAX_THINKING_TOKENS:'x',CLAUDE_CODE_MAX_OUTPUT_TOKENS:'x',ANTHROPIC_DEFAULT_OPUS_MODEL:'x',ANTHROPIC_SMALL_FAST_MODEL:'x',GITHUB_TOKEN:'x',AWS_REGION:'x',AWS_PROFILE:'x',HTTPS_PROXY:'x',
    OTEL_EXPORTER_OTLP_ENDPOINT:'x',CLAUDE_CODE_USE_POWERSHELL_TOOL:'x',CLAUDE_CODE_MAX_CONTEXT_TOKENS:'x'}};
  const mock = {spawn() {return {}; }}, native = {startProcess(){return {};}};
  const appStart = {sessionQuerySpawner:{spawnSessionQuery: make=>make()}};
  const unwatchTest = a.watch(appStart);
  const detach = engines({childProcess:mock,native},()=>null,assert.fail,null,null,(...args)=>({...a.start(...args),attach(){}}));
  for (const win of [false,true]) {
    const launch = (folder, extra=[])=>appStart.sessionQuerySpawner.spawnSessionQuery(()=>{
      const argv=['--model',id+':opus','--session-id=s','--input-format=stream-json',...extra];
      return win ? native.startProcess({program,folder,commandLine:[program,...argv].join(' '),environment:[]},()=>{}) : mock.spawn(program,argv,{cwd:folder,env});
    },null,{model:id+':opus',sessionId:'s'});
    assert.throws(()=>launch(), /working folder/);
    for(const [file,data,key,skip] of [[shared,{apiKeyHelper:'fake'},'apiKeyHelper','user,local'],[local,{env:{ANTHROPIC_BASE_URL:'fake'}},'ANTHROPIC_BASE_URL','project,user'],[user,{forceLoginGatewayUrl:'fake'},'forceLoginGatewayUrl','local,project']]) {
      fs.writeFileSync(file,JSON.stringify(data));
      assert.throws(()=>launch(cwd),e=>e.message.includes(key)&&!e.message.includes('fake'));
      launch(cwd,['--setting-sources='+skip]);
      fs.writeFileSync(file,JSON.stringify(innocent)); launch(cwd);
    }
  }
  detach(); unwatchTest();
  const cp = { spawn: (file, args, opts) => ({ args, env: opts.env }) };
  const undo = engines({ childProcess: cp }, model => model.includes(':') ? model.split(':')[0] : null, () => { throw Error('gateway'); }, null, null, a.start);
  const run = id => cp.spawn(program, args(id), { env, cwd });
  assert.equal(cp.spawn(program, ['--model', 'sonnet', '--output-format', 'stream-json'], { env, cwd }).env, env);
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
      [...args(who), '--input-format=stream-json', '--session-id', 's'], env, program, cwd), null, { model: who + ':sonnet', sessionId: 's' });
    assert.equal(it.args[2], 'sonnet'); assert.equal(it.env.CLAUDE_SECURESTORAGE_CONFIG_DIR, store.read(who).folder); assert(!it.env.CLAUDE_CONFIG_DIR);
    const result = await require('util').promisify(require('child_process').execFile)(process.execPath, [fake], { env: it.env });
    assert(!JSON.parse(result.stdout).names.some(k => names.includes(k)));
  }));
  assert.throws(() => cp.spawn(program, [...args(id), '--input-format', 'stream-json'], { env, cwd }), /desktop login/i);
  undo();
  let checks = 0;
  const known1 = { async accountInfo() { checks++; return {...subscription,email:'first@example.test'}; } };
  const desktop = accounts(home, store, command, undefined, assert.fail), app = { sessionQuerySpawner: { spawnSessionQuery: make => make() } }, unwatched = desktop.watch(app);
  const child = {spawn(file, args, opts) {
    assert(args.includes('opus'));
    return require('child_process').spawn(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], opts);
  }};
  const port = {postMessage:assert.fail};
  const off = engines({childProcess:child,ports:[port]}, known.of, assert.fail, null, null, desktop.start);
  const launch = ['--model',id + ':opus','--input-format','stream-json','--resume','s','--settings','{}'];
  assert.throws(() => port.postMessage({type:'spawn',command:program,args:launch,env}), /desktop login/);
  assert.throws(() => child.spawn(program,launch,{env,cwd}), /desktop login/, 'an engine the app did not start for a chat does not start');
  let proc;
  app.sessionQuerySpawner.spawnSessionQuery(() => { proc = child.spawn(program,launch,{env,cwd}); return known1; }, null, { model: id + ':opus', resume: 's' });
  let text = '';
  proc.stdout.on('data', b => text += b);
  proc.stdin.write('{"type":"update_environment_variables","variables":{"CLAUDE_CODE_OAUTH_TOKEN":"fake"}}\n{"type":"user"}\n');
  await new Promise(resolve => setTimeout(resolve,500));
  proc.stdin.end(); await require('events').once(proc,'close');
  assert.equal(checks,2); assert.equal(text,'{"type":"user"}\n'); off(); unwatched();
  // Remote Control keeps the desktop's account: the engine may ask for that login by name, never for the one that pays for messages.
  {
    const sessions = 'CLAUDE_CODE_SDK_HAS_SESSIONS_OAUTH_REFRESH', quiet = 'CLAUDE_CODE_SDK_HAS_QUIET_SESSIONS_ASK';
    const appEnv = { PATH: process.env.PATH, [sessions]: '1', [quiet]: '1', CLAUDE_CODE_SDK_HAS_OAUTH_REFRESH: '1', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_CODE_USER_EMAIL: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'fake' };
    let login = 'given';
    const one = accounts(home, store, command, undefined, undefined, who => who === id ? login : ''), spawner = { spawnSessionQuery: make => make() }, asked = [];
    const leave = one.watch({ sessionQuerySpawner: spawner });
    const ask = async request => { asked.push(request?.kind); return 'fake'; };
    const begin = options => spawner.spawnSessionQuery(() => one.start(id, [...args(id), '--input-format=stream-json', '--session-id', 's'], appEnv, program, cwd), null, options);
    const options = { model: id + ':sonnet', sessionId: 's', getOAuthToken: ask }, had = begin(options).env;
    assert.equal(had[sessions], '1'); assert.equal(had[quiet], '1');
    assert.equal(had.CLAUDE_CODE_SDK_HAS_OAUTH_REFRESH, '1'); assert.equal(had.CLAUDE_CODE_ENTRYPOINT, 'claude-desktop'); assert(!had.CLAUDE_CODE_USER_EMAIL); assert.equal(had.CLAUDE_CODE_OAUTH_TOKEN, 'given', 'this account\'s own login, never the app\'s');
    for (const kind of ['sessions', 'sessions_quiet']) assert.equal(await options.getOAuthToken({ kind }), 'fake');
    for (const request of [undefined, {}, { kind: 'gateway' }, { kind: 'sessions_other' }, { kind: 'model' }]) assert.equal(await options.getOAuthToken(request), null);
    assert.deepEqual(asked, ['sessions', 'sessions_quiet']);
    const plain = options => { const { env } = begin(options); assert(!(sessions in env) && !(quiet in env) && !('CLAUDE_CODE_OAUTH_TOKEN' in env)); };
    plain({ model: id + ':sonnet', sessionId: 's' });   // an app that answers no such question
    for (const [key, value] of Object.entries(appEnv)) if (/^CLAUDE_CODE_(?:SDK|ENTRY)/.test(key)) { delete appEnv[key]; plain({ model: id + ':sonnet', sessionId: 's', getOAuthToken: ask }); appEnv[key] = value; }
    const sealed = Object.freeze({ model: id + ':sonnet', sessionId: 's', getOAuthToken: ask });
    plain(sealed);   // where the filter can't be put in, no login is handed over
    login = ''; plain({ model: id + ':sonnet', sessionId: 's', getOAuthToken: ask });
    const usual = { model: 'sonnet', getOAuthToken: ask };
    spawner.spawnSessionQuery(() => {}, null, usual); assert.equal(usual.getOAuthToken, ask, 'chats on the first account stay as they are');
    leave();
    // A refused login of a further account leaves the desktop's own alone.
    const thrown = [], keeper = { async invalidateRejectedCcdToken(chat, why) { thrown.push([chat.model, why]); return 'gone'; } };
    const off = one.watch({ sessionQuerySpawner: spawner, cliOAuthTokenKeeper: keeper });
    assert.equal(await keeper.invalidateRejectedCcdToken({ model: id + ':sonnet' }, 'x'), undefined); assert.deepEqual(thrown, []);
    assert.equal(await keeper.invalidateRejectedCcdToken({ model: 'sonnet' }, 'x'), 'gone'); assert.deepEqual(thrown, [['sonnet', 'x']]);
    off(); await keeper.invalidateRejectedCcdToken({ model: id + ':sonnet' }, 'y'); assert.equal(thrown.length, 2);
    const before = spawner.spawnSessionQuery, locked = Object.freeze({ invalidateRejectedCcdToken() {} });
    (() => { 'use strict'; try { one.watch({ sessionQuerySpawner: spawner, cliOAuthTokenKeeper: new Proxy(locked, { set() { throw Error('locked'); } }) }); assert.fail('it should say so'); } catch (e) { assert.equal(e.message, 'locked'); } })();
    assert.equal(spawner.spawnSessionQuery, before, 'half of it never stays');
  }
  // A new chat: until its first message is answered the app lists it without its connection.
  const told = [];
  const first = accounts(home, store, command, undefined, text => told.push(text));
  let emails = 0;
  const spawner = { spawnSessionQuery(make, input, options) { return make({ prompt: input, options }); } };
  const unwatch = first.watch({ sessionQuerySpawner: spawner });
  const offFresh = engines({ childProcess: child, ports: [port] }, known.of, assert.fail, null, null, first.start);
  let fresher, answer = '';
  const connection = { async accountInfo() { emails++; return { ...subscription, email: 'sample@example.test' }; } };
  const made = spawner.spawnSessionQuery(({ options }) => {
    fresher = child.spawn(program, ['--model', options.model, '--input-format', 'stream-json', '--session-id', options.sessionId, '--settings', '{}'], { env, cwd });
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
      proc = child.spawn(program, ['--model', id + ':opus', '--input-format', 'stream-json', ...options.flags, '--settings', '{}'], { env, cwd });
      return { accountInfo };
    }, null, { model: id + ':opus', ...options.ids });
    proc.got = ''; proc.stdout.on('data', b => proc.got += b); proc.stdin.on('error', () => {}); proc.closed = require('events').once(proc, 'close');
    proc.stdin.write('{"type":"user"}\n');
    return proc;
  };
  const right = async () => ({ ...subscription, email: 'sample@example.test' }), never = async () => { throw Error('no answer'); };
  for (const second of [{ ids: { sessionId: 'fork', resume: 'twin' }, flags: ['--session-id', 'fork', '--resume', 'twin'] }, { ids: { sessionId: 'twin' }, flags: ['--session-id', 'twin'] }]) {
    const one = start({ ids: { sessionId: 'twin' }, flags: ['--session-id', 'twin'] }, never), two = start(second, right);
    await one.closed; await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(one.got, '', 'a start whose own account is unknown sends nothing');
    assert.equal(two.got, '{"type":"user"}\n'); two.stdin.end(); await two.closed;
  }
  const opts = {ids:{sessionId:'test'}, flags:['--session-id','test']};
  const settings = path.join(normal,'settings.json');
  for (const data of [{env:{CLAUDE_CODE_USE_BEDROCK:'fake'}},{apiKeyHelper:'fake'},{env:{CLAUDE_FUTURE_AUTH_TOKEN:'fake'}},
    ...['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','ANTHROPIC_BASE_URL','ANTHROPIC_CUSTOM_HEADERS','CLAUDE_CODE_OAUTH_TOKEN','CLAUDE_CONFIG_DIR','CLAUDE_SECURESTORAGE_CONFIG_DIR','CLAUDE_CODE_USE_VERTEX','CLAUDE_CODE_USE_FOUNDRY','CLAUDE_CODE_USE_GATEWAY','CLAUDE_CODE_USE_ANTHROPIC_AWS','CLAUDE_CODE_HOST_CREDS_FILE','CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST','CLAUDE_CODE_ORGANIZATION_UUID'].map(k=>({env:{[k]:'fake'}}))]) {
    fs.writeFileSync(settings, JSON.stringify(data));
    assert.throws(()=>start(opts,right), e=>/settings/.test(e.message) && !e.message.includes('fake'));
  }
  fs.writeFileSync(settings, JSON.stringify({hooks:{},env:{CLAUDE_AUTOCOMPACT_PCT_OVERRIDE:'85'}}));
  const mode = path.join(r.folder,'mode');
  for (const value of ['wrong','ignored','missing']) {
    fs.writeFileSync(mode,value);
    const bad = start(opts,right); await bad.closed; assert.equal(bad.got,'');
  }
  // A run on this account leaves its organisation's name in the settings both accounts share. The logins decide, not that name.
  fs.writeFileSync(path.join(home,'label'),'');
  const mixed = start(opts,right); await mixed.closed; assert.equal(mixed.got,'','the wrong login is still refused');
  fs.unlinkSync(mode);
  const named = start(opts,right); await Promise.race([require('events').once(named.stdout,'data'), named.closed]); assert.equal(named.got,'{"type":"user"}\n','a wrong name in the shared settings stops nothing');
  named.stdin.end(); await named.closed; fs.unlinkSync(path.join(home,'label'));
  const later = start(opts,right); await require('events').once(later.stdout,'data');
  fs.writeFileSync(mode,'ignored');
  later.stdin.write('{"type":"update_environment_variables","variables":{"CLAUDE_CODE_OAUTH_TOKEN":"fake"}}\n{"type":"user"}\n');
  await later.closed; assert.equal(later.got,'{"type":"user"}\n');
  // A call that takes an engine started ahead of time starts none itself. Neither a later start nor one of another chat may use its connection.
  for (const [later, session] of [[true, 'other'], [true, 'spare'], [false, 'other']]) {
    const refused = new Promise(resolve => spawner.spawnSessionQuery(() => {
      const go = () => { try { child.spawn(program, ['--model', id + ':opus', '--input-format', 'stream-json', '--session-id', session, '--settings', '{}'], { env, cwd }); resolve(''); } catch (e) { resolve(e.message); } };
      if (later) setImmediate(go); else go();
      return { accountInfo: right };
    }, null, { model: id + ':opus', sessionId: 'spare' }));
    assert.match(await refused, /Cannot check the desktop login/, 'an engine nobody vouched for does not start');
  }
  assert.equal(told.length, 7);
  offFresh(); unwatch();
  const again = accounts(home, store, command);
  assert.throws(() => desktop.start(id, launch.map(x => x === 'stream-json' ? 'text' : x), env), /desktop login/);
  const guard = engines({childProcess:child}, known.of, assert.fail, null);
  assert.throws(() => child.spawn(program,launch,{env,cwd}), /Turn on Providers/); guard();
  store.remove(other);
  assert.throws(() => desktop.start(other, args(other), env), /folder/);
  fs.renameSync(r.folder, r.folder + '-away');
  assert.throws(() => again.start(id, args(id), env), /folder/);
  assert.equal((await again.status(id)).state, 'missing');
  console.log('claudeaccountstest ok');
})().finally(() => fs.rmSync(home, { recursive: true, force: true }));
