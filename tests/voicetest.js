// Voice routing on stand-in pages, with no live sockets or providers.
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const { EventEmitter } = require('node:events'), { execFileSync } = require('node:child_process');
const oldSource = file => execFileSync('git', ['show', `2b24041:plugins/Providers/${file}`], { cwd: __dirname, encoding: 'utf8' });
const source = file => process.argv.includes('--old')
  ? oldSource(file)
  : fs.readFileSync(`${__dirname}/../plugins/Providers/${file}`, 'utf8');
const voice = (process.argv.includes('--old') ? '' : source('../_core/Claude/Page/voicebutton.js')) + source('voice.js'), index = source('index.js');
const tick = () => new Promise(resolve => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 5; i++) await tick(); };
const user = (text, id = text) => ({ type: 'agent_chat_line', data: { speaker: 'user', text, message_uuid: id } });
const assistant = text => ({ type: 'agent_chat_line', data: { speaker: 'assistant', text } });
const msg = (role, content) => ({ role, content });

function page() {
  class Socket extends EventTarget {
    readyState = 0;
    close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
    sendEvent(data) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) })); }
  }
  const spoken = [];
  const document = new EventTarget(), window = { WebSocket: Socket, spoken };
  const env = vm.createContext({ document, window, MessageEvent, AbortController });
  const wc = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, getURL: () => 'https://claude.ai/',
    executeJavaScript: async code => { await tick(); return vm.runInContext(code, env); },
  });
  const click = name => {
    const pane = { querySelector: () => ({ getAttribute: () => `Model: ${name}` }) };
    const button = { closest: () => pane, getAttribute: () => 'Talk to Claude' };
    const event = new Event('click');
    Object.defineProperty(event, 'target', { value: { closest: () => button } });
    document.dispatchEvent(event);
  };
  const open = async () => {
    const socket = new window.WebSocket();
    const heard = [];
    socket.addEventListener('message', e => heard.push(JSON.parse(e.data)));
    const init = () => socket.sendEvent({ type: 'session_server_initialized', data: { media: 'webrtc' } });
    await settle(); socket.readyState = 1;
    await settle(); init();
    return { socket, heard, init, say: (text, id) => socket.sendEvent(user(text, id)), end: () => socket.sendEvent(assistant('native')) };
  };
  const call = async name => { click(name); await settle(); return open(); };
  return { wc, window, Socket, click, open, call, spoken };
}

async function test() {
  const a = page(), b = page(), app = new EventEmitter(), turn = { undo: [] }, asks = [];
  const start = index.indexOf('function pages('), end = index.indexOf('\nmodule.exports', start);
  let deadline = 20000;
  const signals = { any: AbortSignal.any, timeout: ms => { assert.equal(ms, 20000); return AbortSignal.timeout(deadline); } };
  const speaker = `window.__VenclaveSpeech ||= {
    speak(text, { onstate }) { window.speechState = onstate; const entry = { text, stopped: false }; window.spoken.push(entry); return { stop() { entry.stopped = true; } }; },
    leave() { if (window.spoken.length) window.spoken.at(-1).stopped = true; delete window.__VenclaveSpeech; }
  };`;
  const pages = new Function('fs', 'path', 'AbortSignal', '{ windows, run, install }', `${index.slice(start, end)}; return pages;`)({ readFileSync: f => f.endsWith('voice.js') ? voice : f.endsWith('speech.js') ? speaker : '' }, require('node:path'), signals, require('../plugins/_core/Claude/App/pages'));
  const ctx = { pluginDir: '', electron: { app, webContents: { getAllWebContents: () => [a.wc, b.wc] } } };
  let models = [{ name: 'One', id: 'one' }, { name: 'Two', id: 'two' }];
  const ask = (model, messages, signal) => new Promise((resolve, reject) => asks.push({ model, messages: JSON.parse(JSON.stringify(messages)), signal, resolve, reject }));
  const shown = () => JSON.stringify([models, []]);
  let legacy, oldWait, oldCall;
  if (!process.argv.includes('--old')) {
    await a.wc.executeJavaScript(`(function(MODELS){${oldSource('voice.js')} })(${JSON.stringify(models)})`);
    oldCall = await a.call('Two');
    legacy = a.window.__VenclaveVoice;
    assert.equal(legacy.route, true);
    oldWait = legacy.next();
  }
  const menu = pages(ctx, turn, shown, ask);
  await settle();
  if (legacy) {
    assert.equal(a.window.__VenclaveVoice.version, 10);
    assert.equal(await oldWait, null);
    assert.equal(legacy.route, false); assert.equal(legacy.capture, false);
    assert.equal(Object.getPrototypeOf(a.window.WebSocket), a.Socket);
    oldCall.say('legacy socket'); oldCall.end(); await settle();
    assert.equal(oldCall.heard.at(-1).data.text, 'native'); assert.equal(asks.length, 0);
  }
  await settle(); await settle(); await settle(); await settle();
  a.click('One');
  const noise = new a.window.WebSocket();
  noise.sendEvent({ type: 'session_server_initialized', data: { media: 'other' } });
  await settle(); await settle();
  await new Promise(resolve => setTimeout(resolve, 2000));
  new a.window.WebSocket().close();
  const first = await a.open();
  first.say('hello');
  first.socket.sendEvent({ type: 'message_sse', event: { type: 'content_block_delta', data: { delta: { type: 'text_delta', text: 'native delta' } } } });
  first.end(); await settle();
  assert.equal(first.heard.at(-1).data.text, 'hello', 'delayed WebRTC launch must buffer the native answer');
  asks[0].resolve('hi'); await settle();
  assert.equal(first.heard.at(-1).data.text, 'hi');
  assert.equal(first.heard.at(-2).event.data.delta.text, 'hi');
  if (legacy) assert.deepEqual({ ...a.spoken.at(-1) }, { text: 'hi', stopped: false });
  first.say('again'); first.end(); await settle();
  if (legacy) assert.equal(a.spoken.at(-1).stopped, true);
  assert.deepEqual(asks[1].messages, [msg('user', 'hello'), msg('assistant', 'hi'), msg('user', 'again')], 'second request includes the first exchange');
  first.say('again'); await settle(); assert.equal(asks.length, 2);
  asks[1].reject(new Error('offline')); await settle();
  assert.equal(first.heard.at(-1).data.text, 'Voice routing failed: offline');
  if (legacy) {
    a.window.speechState('error', 'Claude speech was refused.');
    assert.equal(first.heard.at(-1).data.text, 'Claude speech was refused.');
  }
  first.say('   '); await settle(); assert.equal(asks.length, 2);
  first.say('third'); first.end(); await settle();
  assert.deepEqual(asks[2].messages.at(-1), msg('user', 'again\nthird'));
  first.say('fourth'); first.end(); await settle();
  assert.equal(asks[2].signal.aborted, true);
  asks[2].resolve('stale'); await settle();
  assert.notEqual(first.heard.at(-1).data.text, 'stale');
  asks[3].resolve('fresh'); await settle(); assert.equal(first.heard.at(-1).data.text, 'fresh');
  const other = await b.call('One'); other.say('other window'); await settle();
  assert.deepEqual(asks.at(-1).messages, [msg('user', 'other window')]);
  first.socket.close();
  first.say('closed'); await settle(); assert.equal(asks.length, 5);
  const second = await a.call('Two'); second.say('new call'); second.end(); await settle();
  assert.equal(asks.at(-1).model, 'two'); assert.deepEqual(asks.at(-1).messages, [msg('user', 'new call')]);
  for (let i = 0; i < 7; i++) {
    asks.at(-1).resolve('y'.repeat(2000)); await settle();
    second.say('x'.repeat(2000) + i); second.end(); await settle();
  }
  const { messages } = asks.at(-1);
  assert.equal(messages.length, 3); assert.equal(messages[0].role, 'user');
  assert.ok(messages.reduce((n, m) => n + m.content.length + 40, 0) <= 8000);
  assert.ok(messages.every((m, i) => m.role !== messages[i - 1]?.role));
  assert.ok(messages.at(-1).content.endsWith('6'));
  second.init();
  const beforeReuse = asks.length;
  second.say('reused without a click'); second.end(); await settle(); await settle();
  assert.equal(asks.length, beforeReuse); assert.equal(second.heard.at(-1).data.text, 'native');
  models.push({ name: 'Nova', id: 'nova' }, { name: 'Nova Mini', id: 'nova-mini' });
  menu.refresh(); await settle();
  const mini = await a.call('Nova Mini High');
  mini.say('longest match'); mini.end(); await settle();
  assert.equal(asks.at(-1).model, 'nova-mini');
  const beforeNovara = asks.length;
  const novara = await a.call('Novara');
  novara.say('not a match'); novara.end(); await settle();
  assert.equal(asks.length, beforeNovara);
  assert.equal(novara.heard.at(-1).data.text, 'native');
  const resumed = await a.call('Two');
  const wrapper = a.window.WebSocket;
  models = [...models]; models.push({ name: 'Three', id: 'three' }); menu.refresh(); await settle();
  assert.equal(a.window.WebSocket, wrapper);
  resumed.say('after refresh'); resumed.end(); await settle(); assert.equal(asks.at(-1).model, 'two');
  assert.deepEqual(asks.at(-1).messages, [msg('user', 'after refresh')]);
  a.click('One'); // abandoned launch, superseded by a native launch
  await settle();
  const count = asks.length;
  const native = await a.call('Claude');
  native.say('native question'); native.end(); await settle();
  assert.equal(native.heard.at(-1).data.text, 'native'); assert.equal(asks.length, count);
  turn.undo[0](); await settle();
  assert.equal(a.window.__VenclaveSpeech, undefined);
  assert.equal(a.window.WebSocket, a.Socket); assert.equal(a.wc.listenerCount('dom-ready'), 0);
  assert.equal(a.wc.listenerCount('destroyed'), 0); assert.equal(app.listenerCount('web-contents-created'), 0);
  pages(ctx, turn, shown, ask); await settle();
  a.click('Two'); // abandoned routed launch, superseded by a different routed model
  const reloaded = await a.call('One'); reloaded.say('reloaded'); reloaded.end(); await settle();
  assert.equal(asks.length, count + 1); assert.equal(asks.at(-1).model, 'one'); assert.deepEqual(asks.at(-1).messages, [msg('user', 'reloaded')]);
  asks.at(-1).resolve('initial'); await settle();
  for (let i = 0; i < 2; i++) {
    reloaded.say('overlap ' + i); await settle();
    const late = asks.at(-1), count = asks.length;
    reloaded.say('interrupt ' + i);
    if (i === 1) reloaded.say('interrupt before marker');
    await settle();
    assert.equal(late.signal.aborted, true);
    late.resolve('wrong turn'); await settle();
    assert.equal(asks.length, count);
    reloaded.end(); // Late end marker, no proven turn ID.
    assert.equal(reloaded.heard.at(-1).data.text, 'native');
  }
  reloaded.say('normal again'); reloaded.end(); await settle();
  assert.deepEqual(asks.at(-1).messages.at(-1), msg('user', 'overlap 0\ninterrupt 0\noverlap 1\ninterrupt 1\ninterrupt before marker\nnormal again'));
  asks.at(-1).resolve('routed again'); await settle();
  assert.equal(reloaded.heard.at(-1).data.text, 'routed again');
  deadline = 5;
  reloaded.say('stalled'); reloaded.end(); await settle();
  assert.equal(reloaded.heard.at(-1).data.text, 'stalled');
  const stalled = asks.at(-1);
  const abort = () => stalled.reject(stalled.signal.reason);
  if (stalled.signal.aborted) abort();
  else stalled.signal.addEventListener('abort', abort, { once: true });
  await new Promise(resolve => setTimeout(resolve, 25)); await settle();
  assert.equal(stalled.signal.reason?.name, 'TimeoutError');
  assert.equal(reloaded.heard.at(-1).data.text, `Voice routing failed: ${stalled.signal.reason.message}`);
  turn.undo[1]();
  // A v9 answer that was held back when the new version takes over still arrives.
  const c = page(), load = code => c.wc.executeJavaScript(`(function(MODELS){${code} })(${JSON.stringify(models)})`);
  await load(oldSource('voice.js'));
  const held = await c.call('One');
  held.say('during the update'); held.end();
  assert.equal(held.heard.at(-1).data.speaker, 'user');
  await load(voice);
  assert.equal(held.heard.at(-1).data.text, 'native');
}

test().then(() => console.log('voice ok'), error => { console.error(error); process.exitCode = 1; });
