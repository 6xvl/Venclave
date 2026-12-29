const assert = require('node:assert/strict'), cp = require('node:child_process');
const { once } = require('node:events');
const { protect, safeArgs } = require('../plugins/Providers/account-stream');
const fake = `require('readline').createInterface({ input:process.stdin }).on('line', text => {
  const m=JSON.parse(text); if(m.request_id) process.stdout.write('ack:'+m.request_id+'\\n');
  else process.stdout.write(text+'\\n');
});`;
const push = JSON.stringify({type:'update_environment_variables',variables:{CLAUDE_CODE_OAUTH_TOKEN:'fake',CLAUDE_CODE_SDK_HAS_OAUTH_REFRESH:'1'}})+'\n';
const line = ' { "type": "user", "text": "é" }\n';
const wait = () => new Promise(r => setTimeout(r, 60));
(async () => {
  const args = ['--input-format','stream-json','--resume','s','--permission-prompt-tool','stdio','--settings','{"permissions":{}}'];
  assert(safeArgs(args));
  for (const bad of ['{"env":{"ANTHROPIC_AUTH_TOKEN":"x"}}','{"apiKeyHelper":"x"}','unknown-file']) assert(!safeArgs(['--settings',bad]));
  for (const info of [{},{apiProvider:'firstParty'},{subscriptionType:'pro'},{apiProvider:'bedrock',subscriptionType:'pro'}]) {
    let killed = false;
    const child = new (require('events').EventEmitter)(); child.stdin = new (require('stream').PassThrough)();
    child.kill = () => killed = true; protect(child,()=>({accountInfo:()=>info}),()=>true,()=>{});
    child.stdin.write(line); await wait(); assert(killed && !child.stdin.readableLength);
  }
  assert(safeArgs(['--settings','{"includeCoAuthoredBy":true,"env":{"MAX_THINKING_TOKENS":"1"}}']));
  const proc = cp.spawn(process.execPath, ['-e',fake], { env:{} });
  let output = '', calls = 0, interrupts = 0, errors = [], callbacks = 0;
  proc.stdout.on('data', b => output += b);
  const query = { accountInfo:async () => ({apiProvider:'firstParty',subscriptionType:'pro',tokenSource: ++calls > 4 ? 'CLAUDE_CODE_OAUTH_TOKEN' : undefined}), interrupt() { interrupts++; } };
  protect(proc, () => query, async () => true, e => errors.push(e));
  const send = s => proc.stdin.write(s, () => callbacks++);
  send(push.slice(0,9)); send(push.slice(9)+line);
  await wait();
  const bytes = Buffer.from(line); send(bytes.subarray(0,-5)); send(bytes.subarray(-5));
  send(push+JSON.stringify({...JSON.parse(push),request_id:'abc'})+'\n');
  await wait(); await wait();
  assert.equal(calls,4); assert.equal(callbacks,5); assert.equal(output,line+line+'ack:abc\n');
  const stopped = once(proc,'exit'); send(push); await stopped;
  assert.equal(interrupts,1); assert.equal(errors.length,1); assert(!errors[0].includes('@'));
  // Not signed in, and two messages joined by a bare CR: the engine gets neither the person's words nor a login.
  for (const [email, text] of [[false, line], ['fake@example.test', push.trim() + '\r' + line]]) {
    const child = cp.spawn(process.execPath, ['-e', fake], { env: {} }), gone = once(child, 'exit'), said = [];
    let got = ''; child.stdout.on('data', b => got += b);
    protect(child, () => ({ accountInfo: async () => ({ email: 'fake@example.test' }) }), async () => email, e => said.push(e));
    child.stdin.on('error', () => {}); child.stdin.write(text);
    await gone; assert.equal(got, ''); assert.equal(said.length, 1);
  }
  const early = new (require('events').EventEmitter)(), notices = [];
  early.stdin = new (require('stream').PassThrough)();
  protect(early, () => null, assert.fail, msg => notices.push(msg));
  early.stdin.write(line); early.emit('exit'); assert.equal(notices.length, 1);
  // An own login handed over at the start: exactly that one, and a renewed login gets in only for Remote Control.
  for (const [info, verified, fine] of [[{}, true, true], [{ tokenSource: undefined, subscriptionType: 'pro' }, true, false], [{ tokenSource: 'ANTHROPIC_AUTH_TOKEN' }, true, false], [{ apiKeySource: 'x' }, true, false], [{ apiProvider: 'bedrock' }, true, false], [{}, false, false]]) {
    const child = new (require('events').EventEmitter)(); let killed = false, got = '';
    child.stdin = new (require('stream').PassThrough)(); child.stdin.on('data', b => got += b); child.kill = () => killed = true;
    protect(child, () => ({ accountInfo: async () => ({ apiProvider: 'firstParty', tokenSource: 'CLAUDE_CODE_OAUTH_TOKEN', ...info }) }), async () => verified, () => {}, true);
    child.stdin.write(JSON.stringify({ type: 'update_environment_variables', variables: { CLAUDE_CODE_OAUTH_TOKEN: 'desktop', CLAUDE_CODE_SESSIONS_OAUTH_TOKEN: 'phone' } }) + '\n' + line);
    await wait(); assert.equal(killed, !fine); assert.equal(got.includes(line), fine); assert(got.includes('phone') && !got.includes('desktop'));
  }
  const usual = new (require('events').EventEmitter)(); let seen = '';
  usual.stdin = new (require('stream').PassThrough)(); usual.stdin.on('data', b => seen += b);
  protect(usual, () => ({ accountInfo: async () => ({ apiProvider: 'firstParty', subscriptionType: 'pro' }) }), async () => true, () => {});
  usual.stdin.write(JSON.stringify({ type: 'update_environment_variables', variables: { CLAUDE_CODE_SESSIONS_OAUTH_TOKEN: 'phone' } }) + '\n'); await wait();
  assert.equal(seen, '', 'without an own login nothing of the desktop gets in');
  console.log('accountstreamtest ok');
})().catch(e => { console.error(e); process.exit(1); });
