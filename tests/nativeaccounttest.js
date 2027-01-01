const assert = require('node:assert/strict'), net = require('node:net'), cp = require('node:child_process');
const { once } = require('node:events');
const { engines } = require('../plugins/_core/Claude/App/engines');
const { protect } = require('../plugins/Providers/account-stream');
const program = 'C:/claude-code/1/abc/claude.exe';
const start = model => ({program, commandLine:`${program} --model ${model} --input-format stream-json --settings "{\\"permissions\\":{}}"`, environment:['VENCLAVE_TEST_START=this one']});
const original = net.Socket, pipes = new Map();
const Socket = net.Socket = new Proxy(original, { construct(target,args) { return pipes.get(args[0]?.fd) || Reflect.construct(target,args); } });
const native = {startProcess(spec, cb) {
  const proc = cp.spawn(process.execPath,['-e','process.stdin.pipe(process.stdout)'],{env:{}});
  pipes.set(proc.pid,proc.stdin);
  proc.text = ''; proc.stdout.on('data',b => proc.text += b);
  proc.done = once(proc,'exit');
  cb({process:{pid:proc.pid,stdin:proc.pid}});
  return proc;
}};
const user = '{"type":"user"}\n', control = '{"type":"control_request"}\n';
const push = '{"type":"update_environment_variables","variables":{"CLAUDE_CODE_OAUTH_TOKEN":"fake"}}\n';
(async () => {
  let agree, other, notices = 0;
  const off = engines({native,childProcess:{spawn(){}}},()=>null,assert.fail,null,null,(id,args,env) => {
    assert.equal(env.VENCLAVE_TEST_START, 'this one', 'the settings of this start, not of the whole app');
    assert.equal(args.at(-1),'{"permissions":{}}');
    const answer = new Promise(resolve => agree = email => resolve(email === 'work' ? {apiProvider:'firstParty',subscriptionType:'pro'} : email === 'empty' ? {} : {apiKeySource:'ANTHROPIC_API_KEY'}));
    return {args,env:{},attach:proc => protect(proc,()=>({accountInfo:()=>answer}),async ()=>true,()=>notices++)};
  });
  const socket = event => new net.Socket({fd:event.process.stdin,readable:false,writable:true});
  const run = () => native.startProcess(start('claude-2:opus'), event => {
    const s = socket(event); s.write(push.slice(0,8)); s.write(push.slice(8)+user+control);
    other = native.startProcess(start('opus'), e => socket(e).end(push));
  });
  const good = run(); assert.equal(net.Socket,Socket); await Promise.all([other.done, once(good.stdout,'data')]);
  assert.equal(other.text,push); assert.equal(good.text,control);
  agree('work'); await once(good.stdout,'data'); assert.equal(good.text,control+user); good.stdin.end(); await good.done;
  const bad = run(); agree('wrong'); await bad.done; await other.done; assert(!bad.text.includes(user)); assert.equal(notices,1);
  const empty = run(); agree('empty'); await empty.done; await other.done; assert(!empty.text.includes(user)); assert.equal(notices,2);
  assert.throws(()=>native.startProcess(start('claude-2:opus'),()=>{}),/desktop login/);
  assert.equal(net.Socket,Socket); off(); console.log('nativeaccounttest ok');
})().catch(e=>{console.error(e);process.exit(1);}).finally(()=>net.Socket=original);
