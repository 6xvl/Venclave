// The ChatSleep plugin on Claude's own class, taken out of the app that is installed.   node sleeptest.js [path of _app.asar]
const fs = require('fs'), path = require('path'), assert = require('assert'), { execSync } = require('child_process');
const DIR = path.join(__dirname, '../plugins/ChatSleep');

let config, cards;   // how Claude sets the class up for its chats, and its class for cards with buttons
function source() {
  let file = process.argv[2];
  if (!file) {
    const at = execSync('powershell.exe -NoProfile -Command "(Get-AppxPackage Claude | Sort-Object Version | Select-Object -Last 1).InstallLocation"').toString().trim();
    file = [at + '/app/resources/_app.asar', at + '/app/resources/app.asar'].find(f => fs.existsSync(f));
  }
  const fd = fs.openSync(file, 'r'), head = Buffer.alloc(16);
  fs.readSync(fd, head, 0, 16, 0);
  const text = Buffer.alloc(head.readUInt32LE(12)); fs.readSync(fd, text, 0, text.length, 16);
  const base = 8 + head.readUInt32LE(4), files = JSON.parse(text).files['.vite'].files.build.files;
  let life;
  for (const f of Object.values(files)) {
    if (!f.offset || !f.size) continue;
    const b = Buffer.alloc(f.size); fs.readSync(fd, b, 0, f.size, base + Number(f.offset));
    const code = b.toString('utf8'), set = /function ([\w$]+)\(e\)\{let n=async t=>\{let n=await e\.endCostsSomeone/.exec(code);
    if (set) config = { name: set[1], code: code.slice(set.index, code.indexOf('return r}', set.index) + 9) };
    const card = code.indexOf('hold(e,n,r){return r.aborted');
    if (card > 0) cards = 'class' + code.slice(code.indexOf('{', code.lastIndexOf('class{', card)), code.indexOf('A listener threw",e)}}}', card) + 23);
    const hit = code.indexOf('startIdleTimeout(e){');
    if (hit < 0 || !code.includes('declinedPauseAlertThreshold:e.')) continue;
    // From its helpers to the end of the class.
    const start = code.lastIndexOf('function', code.lastIndexOf('visibilityKnown&&', hit)), open = code.indexOf('{', code.lastIndexOf('class', hit));
    let depth = 0, i = open;
    for (let quote = ''; i < code.length; i++) {
      const c = code[i];
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; else if (quote === '`' && c === '$' && code[i + 1] === '{') { let d = 1; for (i += 2; d; i++) d += code[i] === '{' ? 1 : code[i] === '}' ? -1 : 0; i--; } continue; }
      if ('"\'`'.includes(c)) quote = c; else if (c === '{') depth++; else if (c === '}' && !--depth) break;
    }
    life = code.slice(start, i + 1);
  }
  if (life && config && cards) return life;
  throw new Error('Claude does this in another way now');
}

(async () => {
  // Time stands still until it is moved.
  let now = 1e12, timers = new Map(), n = 1;
  const clock = { set: (f, ms) => { timers.set(n, { f, at: now + ms }); return n++; }, clear: id => timers.delete(id) };
  const go = async minutes => { const end = now + minutes * 60000; for (;;) { const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; now = next[1].at; timers.delete(next[0]); await next[1].f(); for (let i = 0; i < 5; i++) await null; } now = end; };
  const code = source(), name = /([\w$]+)=class\{/.exec(code)[1], quiet = new Proxy({}, { get: () => () => {} });
  const names = [...new Set(code.match(/(?<![\w$.])[A-Za-z_$][\w$]*(?=\.[A-Za-z_$]|\()/g))].filter(x => !(x in globalThis) && !/^(if|for|while|switch|catch|return|function|this|constructor|super)$/.test(x));
  const helpers = new Proxy({}, { has: (_, k) => typeof k === 'string' && !(k in globalThis) && names.includes(k), get: (_, k) => k === Symbol.unscopables ? undefined : new Proxy(function () {}, { get: (_, p) => p === 'EFn' ? String : quiet, apply: () => undefined }) });
  const Real = new Function('helpers', 'setTimeout', 'clearTimeout', 'Date', 'performance', `with(helpers){${code.replace(/^/, '')};return ${name}}`)(helpers, clock.set, clock.clear, { now: () => now }, { now: () => now });

  const Cards = new Function('t', 'q', 'Vp', 'Up', `return ${cards}`)({ lRn: x => typeof x === 'object', lPn: quiet }, { randomUUID: () => 'card' }, 32768, () => undefined);
  const cardBefore = { ...Object.getOwnPropertyDescriptors(Cards.prototype) };
  const log = [], awake = new Set(), work = new Set(), ended = [];
  const make = (more = {}) => new Real({ idleTimeoutMs: () => 15 * 60000, timeoutOnHidden: true, hasActiveQuery: id => awake.has(id), onWarmUp: async id => { awake.add(id); }, onDisconnect: async id => { if (!work.has(id)) { awake.delete(id); ended.push(id); } }, ...more });
  // The window: its keys, and who listens.
  const ears = new Set(), window = { on: (_, f) => ears.add(f), removeListener: (_, f) => ears.delete(f) }, news = new Set();
  const electron = { webContents: { getAllWebContents: () => [window] }, app: { on: (_, f) => news.add(f), removeListener: (_, f) => news.delete(f) } };
  const press = () => { for (const f of ears) f({}, { type: 'keyDown' }); };
  Date.now = () => now; global.setTimeout = clock.set; global.clearTimeout = clock.clear;
  const plugin = require(DIR), ctx = { venclave: { setting: async key => ({ minutes: 2 })[key] }, log: x => log.push(x), electron, modules: { a: { exports: { get bad() { throw 1; }, x: 5 } }, b: { exports: { Zz: Real, Yy: Cards } } } };
  const before = Object.fromEntries(Object.getOwnPropertyNames(Real.prototype).map(k => [k, Real.prototype[k]]));
  const chat = (life, id, shown) => { life.registerSession(id); life.onVisibilityChange(id, shown); awake.add(id); life.onQueryInstalled(id); life.onMessageSent(id); work.add(id); };
  const turnEnds = (life, id) => { work.delete(id); life.onTurnComplete(id); };

  // As Claude does it alone: 15 minutes, and never on screen.
  let life = make();
  chat(life, 'seen', true); chat(life, 'away', false); turnEnds(life, 'seen'); turnEnds(life, 'away');
  await go(14); assert.deepEqual([...awake], ['seen', 'away']); await go(2); assert.deepEqual([...awake], ['seen']); await go(60); assert.deepEqual([...awake], ['seen']);

  await plugin.start(ctx); awake.clear(); ended.length = 0; life = make();
  for (const id of ['1', '2', '3', '4', '5', '6']) { chat(life, id, true); turnEnds(life, id); }
  await go(1.9); assert.equal(awake.size, 6); await go(0.2); assert.equal(awake.size, 0, 'six on screen that do nothing: none runs');
  // At work: however long it takes.
  chat(life, 'busy', true); chat(life, 'busy2', false); await go(30); assert.deepEqual([...awake], ['busy', 'busy2']);
  life.onVisibilityChange('busy', false); life.onVisibilityChange('busy', true); await go(30); assert(awake.has('busy'));
  // Its answer is there but something still runs: asked again until that is over.
  turnEnds(life, 'busy'); work.add('busy'); await go(20); assert(awake.has('busy')); work.clear(); await go(2.1); assert(!awake.has('busy'));
  // A message in time keeps it awake.
  turnEnds(life, 'busy2'); await go(1.5); life.onMessageSent('busy2'); work.add('busy2'); await go(10); assert(awake.has('busy2')); turnEnds(life, 'busy2'); await go(2.1); assert(!awake.has('busy2'));
  // Looked at again: it wakes up, and sleeps again when nobody writes.
  life.onVisibilityChange('busy2', true); await go(0.1); assert(awake.has('busy2')); await go(3); assert(!awake.has('busy2'));
  // Started ahead by a look or a key, used, and then left alone on screen.
  awake.add('ahead'); life.registerSession('ahead'); life.onVisibilityChange('ahead', true); life.noteStartedAhead('ahead', { byView: true }); life.onQueryInstalled('ahead'); life.noteUsed('ahead');
  await go(2.1); assert(!awake.has('ahead'));
  // Writing a long message: awake as long as keys come, and those not on screen sleep all the same.
  chat(life, 'long', true); chat(life, 'other', false); turnEnds(life, 'long'); turnEnds(life, 'other');
  for (let i = 0; i < 10; i++) { await go(1); press(); } assert(awake.has('long')); assert(!awake.has('other')); await go(4.1); assert(!awake.has('long'));
  // Its process ends at work, of which this class hears nothing, and another one is started.
  chat(life, 'died', true); awake.delete('died'); work.delete('died'); await go(1); awake.add('died'); life.onQueryInstalled('died'); await go(2.1); assert(!awake.has('died'));
  chat(life, 'died', true); await go(30); assert(awake.has('died'), 'at work again'); turnEnds(life, 'died'); await go(2.1); assert(!awake.has('died'));
  // One that Claude gives an hour keeps it.
  const hour = make({ idleTimeoutMs: () => 60 * 60000 }); chat(hour, 'h', false); turnEnds(hour, 'h'); await go(58); assert(awake.has('h')); await go(3); assert(!awake.has('h'));
  // Claude's own timer switched off, as it is in 20.3155: the chats sleep all the same.
  const off = make({ idleTimeoutMs: () => 0 }); chat(off, 'n', true); turnEnds(off, 'n'); await go(1.9); assert(awake.has('n')); await go(0.2); assert(!awake.has('n'));
  // Set up as Claude does it for its chats: with a question, a card or a side chat open none is ended, however long it is.
  const open = { parksOnUser: new Set(), hasDialog: new Set(), hasSideChat: new Set() }, reasons = [], seen = [];
  const deps = { held: id => ({ query: awake.has(id) }), endCostsSomeone: async id => open.parksOnUser.has(id) || open.hasDialog.has(id), warmSession: async id => { awake.add(id); },
    pauseSession: async (id, reason) => { seen.push(real.getState(id).unused); reasons.push(reason); awake.delete(id); } };
  for (const k of Object.keys(open)) deps[k] = id => open[k].has(id);
  const parts = { X: { Wt: Real, Kt: () => false }, c: { E: () => false }, t: { tx: () => false, Xhn: () => 0, Wln() {} }, Zm: () => false, V2e: 12, H2e: 36e5, B2e: () => 0 };
  const real = new Function('parts', `with(parts){${config.code};return ${config.name}}`)(parts)(deps); delete real.config.onCredentialRevoked;   // listens to Claude's login, which isn't here
  for (const k of Object.keys(open)) {
    chat(real, k, true); open[k].add(k); turnEnds(real, k); await go(60); assert(awake.has(k), k); assert(!Object.hasOwn(real, 'getState'));
    open[k].clear(); await go(2.1); assert(!awake.has(k), k + ' is over');
  }
  // A card with buttons, which Claude's check leaves out; also after the plugin is started anew.
  const store = new Cards(() => {}), signal = new AbortController().signal;
  chat(real, 'card', true); store.hold('card', { actions: [] }, signal); turnEnds(real, 'card'); await go(60); assert(awake.has('card'));
  plugin.stop(); await plugin.start(ctx); await go(60); assert(awake.has('card'), 'started anew'); assert(store.read('card'));
  store.respond('card', 'card', 'cancelled'); await go(2.1); assert(!awake.has('card'), 'card is over'); reasons.pop(); seen.pop();
  assert.deepEqual(reasons, [undefined, undefined, undefined]); assert.deepEqual(seen, [false, false, false], 'the chat itself is not changed');
  // Claude's other users of the class.
  const cowork = make({ name: 'cowork' }); chat(cowork, 'c', true); turnEnds(cowork, 'c'); await go(40); assert(awake.has('c')); assert.equal(cowork.config.armOnTurnComplete, 'when-hidden');
  // Off and on again, or another time set: the idle ones on screen are timed anew, those at work stay.
  chat(life, 'again', true); turnEnds(life, 'again'); chat(life, 'works', true); await go(1); plugin.stop(); await go(60); assert(awake.has('again'));
  await plugin.start(ctx); await go(2.1); assert(!awake.has('again')); assert(awake.has('works')); turnEnds(life, 'works'); await go(2.1); assert(!awake.has('works'));
  // Off: everything as it was.
  plugin.stop();
  for (const k of Object.keys(before)) assert.equal(Real.prototype[k], before[k], k);
  for (const k of Object.keys(cardBefore)) assert.equal(Cards.prototype[k], cardBefore[k].value, k);
  assert.equal(life.config.armOnTurnComplete, 'when-hidden'); assert.equal(ears.size + news.size, 0);
  chat(life, 'off', true); turnEnds(life, 'off'); await go(60); assert(awake.has('off'), 'as Claude does it');
  await plugin.start({ ...ctx, modules: {} }); assert.equal(log.length, 0); await go(3); assert(/another way/.test(log.pop())); plugin.stop();
  // Claude loads it after the plugins; or the plugin is off before that.
  const later = {}; await plugin.start({ ...ctx, modules: later }); await go(0.5); later.b = ctx.modules.b; await go(0.2); assert.notEqual(Real.prototype.getTimeoutMs, before.getTimeoutMs); plugin.stop(); assert.equal(Real.prototype.getTimeoutMs, before.getTimeoutMs);
  const never2 = {}; await plugin.start({ ...ctx, modules: never2 }); plugin.stop(); never2.b = ctx.modules.b; await go(3); assert.equal(Real.prototype.getTimeoutMs, before.getTimeoutMs);
  // Without its setting it must not start at all, and stopped at once it leaves nothing.
  await assert.rejects(plugin.start({ ...ctx, venclave: { setting: async () => undefined } }), /minutes/); plugin.stop();
  const early = plugin.start(ctx); plugin.stop(); await early;
  assert.equal(Real.prototype.getTimeoutMs, before.getTimeoutMs);
  assert.deepEqual(log, []);
  console.log('sleep ok');
})().catch(e => { console.log(e.stack.slice(0, 900)); process.exit(1); });
