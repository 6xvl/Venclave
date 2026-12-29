// The Providers tab with a real mouse and keyboard in Edge: the real plugins, a stand-in for Claude's app and for the services.
//   node providertabtest.js [folder for pictures]
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const edge = require('./edge');
const shots = process.argv[2], work = fs.mkdtempSync(path.join(os.tmpdir(), 'providertab-')), data = path.join(work, 'data');
delete process.env.DEEPSEEK_API_KEY;
process.env.CODEX_HOME = path.join(work, 'codex');
if (shots) fs.mkdirSync(shots, { recursive: true });
const services = require('../plugins/Providers/services'), providers = require('../plugins/Providers'), panel = require('../plugins/PluginsV2');
const KEY = 'fake-good-key-123', WRONG = 'fake-wrong-key-456';

let many = false, gives = true, late = null;
const asked = [];
const service = http.createServer((req, res) => {
  asked.push(req.method + ' ' + req.url);
  const send = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  if (req.url.startsWith('/own/late')) { const give = () => send(200, { data: [{ id: 'm', object: 'model' }] }); if (late) give(); else late = give; return; }
  if (!gives && req.url.startsWith('/own')) return send(404, {});
  if (!req.url.startsWith('/own') && req.headers.authorization !== 'Bearer ' + KEY) return send(401, { error: { message: 'Invalid key' } });
  send(200, { object: 'list', data: (many ? Array.from({ length: 300 }, (_, i) => 'maker/model-' + i) : ['llama-5-70b', 'gpt-oss-240b', 'qwen4-32b']).map(id => ({ id, object: 'model', context_window: 131072 })) });
});

const CLAUDE = { dark: '', light: ':root{color-scheme:light;--cds-text-primary:#1f1e1d;--cds-text-secondary:#6b6a66;--cds-border-line:#0000001f;--cds-fill-ghost-hover:#0000000d;--cds-fill-accent:#2a78d6;--cds-text-danger:#b3261e;--cds-surface-2:#fff;--cds-fill-card:#00000005;--cds-fill-secondary-hover:#00000038;--cds-surface-popover:#fff}body{background:#f5f4ef}' };
const html = '<!doctype html><meta charset=utf8><style id=mode></style><body style="background:#262624"><script>window.CLAUDE=' + JSON.stringify(CLAUDE) + '</script>';

class Port { postMessage() {} close() {} }
const session = (id, model) => [id, { sessionId: id, model, backend: { kind: 'local' }, lastActivityAt: Date.now() }];
const sessions = new Map([session('a', 'claude-opus-5-6')]);
const app = { sessions, sessionQuerySpawner: { spawnSessionQuery() {} }, availableCodeModelIds: ['claude-opus-5-6'], setAvailableCodeModels() {}, async applyModelByRestart() { return 'restarted'; }, sessionModelSettings: { async setModel() {}, childModel() {} }, sessionTitleSync: { async maybeTitleViaCli() {} } };
const logs = [], opened = [], sent = [], made = [];
const accountsOf = require('../plugins/Providers/claude-accounts'), realAccounts = accountsOf.accounts;
accountsOf.accounts = (...all) => ({ ...realAccounts(...all), async login(id, make) { made.push([id, make]); } });

(async () => {
  await new Promise(r => service.listen(0, '127.0.0.1', r));
  const at = 'http://127.0.0.1:' + service.address().port;
  for (const [id, s] of Object.entries(services)) { s.api = `${at}/${id}/v1`; if (s.proof) s.proof = `${at}/${id}/key`; }
  fs.mkdirSync(path.join(data, 'ProviderList'), { recursive: true });
  for (const id of ['local', 'ollama']) fs.writeFileSync(path.join(data, 'ProviderList', id + '.json'), '{"enabled":false}');
  const page = await edge(html, { width: 1000, height: 800, shots }), { ev, nap, click, key } = page;
  // The window of the app: what the plugins run in it goes to the page, and what it gives back is kept to look for keys.
  const wc = { isDestroyed: () => false, getURL: () => 'https://claude.ai/x', on() {}, once() {}, removeListener() {}, executeJavaScript: async code => { const back = await ev(code); if (!code.includes('.poll()')) sent.push(code); return back; } };
  const base = { safeStorage: { isEncryptionAvailable: () => true, encryptString: t => Buffer.from(t).reverse(), decryptString: b => Buffer.from(b).reverse().toString() }, app: { getPath: () => work, on() {}, removeListener() {} }, shell: { openExternal: u => opened.push(u), openPath() {} }, MessageChannelMain: class { port1 = new Port(); port2 = new Port(); } };
  // The page's model menu, as the plugin hears it: `picks` answers the question it is waiting with.
  let picks = null;
  const chatPage = { ...wc, executeJavaScript: code => code === 'window.__VenclaveProviders?.next()' ? new Promise(r => { picks = r; }) : Promise.resolve(null) };
  const told = [], ctx = { venclave: { setting: async () => '', notice: n => told.push(n) }, userDir: work, pluginDir: path.join(__dirname, '../plugins/Providers'), log: t => logs.push(t), modules: { a: { exports: { claudeCodeSessionManager: app } }, b: { exports: { generateTitle() {}, generateTitleAndBranch() {} } } }, electron: { ...base, webContents: { getAllWebContents: () => [chatPage] } } };
  const entry = { module: providers, started: false }, card = () => ({ name: 'Providers', enabled: entry.started, started: entry.started, settings: [] });
  globalThis.__claudePlugins = { dir: path.join(__dirname, '../plugins'), entries: new Map([['Providers', entry]]), status: () => [card()], _catalog: () => new Map([['Providers', 1]]), async setEnabled(_, on) { if (on) { await providers.start(ctx); entry.started = true; } return [card()]; } };
  panel.start({ pluginDir: path.join(__dirname, '../plugins/PluginsV2'), electron: { ...base, webContents: { getAllWebContents: () => [wc] } } });

  const C = name => `#venclave [data-control=${JSON.stringify(name)}]`, text = sel => ev(`(document.querySelector(${JSON.stringify(sel)})||{}).textContent||''`), whole = () => text('#venclave .v-list');
  const until = async (test, why) => { for (let i = 0; i < 80; i++) { if (await test()) return; await nap(50); } throw new Error(why + '\n' + await whole()); };
  const says = (words, why = words) => until(async () => (await whole()).includes(words), 'not there: ' + why);
  const type = async (name, words) => { await click(C(name)); await page.send('Input.insertText', { text: words }); };
  const both = async name => { for (const mode of ['dark', 'light']) { await ev(`document.getElementById('mode').textContent=CLAUDE.${mode};0`); await page.shot(`${name}-${mode}`); } await ev(`document.getElementById('mode').textContent='';0`); };
  const tidy = async () => assert.equal(await ev(`(()=>{const l=document.querySelector('#venclave .v-list'),r=l.getBoundingClientRect();return Array.from(l.querySelectorAll('button,input,select,b,small,p')).filter(e=>{const x=e.getBoundingClientRect();return x.width&&(x.right>r.right+1||x.left<r.left-1)}).map(e=>e.outerHTML.slice(0,120)).join('\\n')})()`), '', 'something goes over the edge');
  const roomy = async () => assert.deepEqual(await ev(`Array.from(document.querySelectorAll('#venclave .v-hold input:not([type=number]),#venclave .v-hold select,#venclave .v-head button')).map(e=>[e,e.getBoundingClientRect()]).filter(([e,r])=>r.right>innerWidth-20||e.matches('input,select')&&r.width<150).map(([e])=>e.outerHTML.slice(0,90))`), [], 'cut off or too small');
  try {
    await until(() => ev('!!window.__ClaudePluginsV2'), 'the panel is there');
    await ev('__ClaudePluginsV2.open()');
    await click('#venclave .v-views button[value=providers]');
    // Off: one button turns it on.
    await says('With Providers you can use other AIs'); await click(C('turn on')); await says('Ollama');
    assert.match(await whole(), /Codex.*Not signed in/); assert.match(await whole(), /DeepSeekCosts money.*Key needed/); assert.match(await whole(), /Ollama.*Off/);

    await click(C('open claude')); await click(C('another')); await type('add name', 'Other Claude');
    await click(C('send')); await says('Other Claude is added.'); await says('Sign in, then press Check now'); await says('Status unknown');
    // A login to hand over: only what setup-token gives, kept encrypted, never shown again, gone with one click.
    const LOGIN = 'sk-ant-oat01-' + 'fakeLogin_-'.repeat(6), file = path.join(data, 'ProviderKeys/claude-2.key');
    await says('Keep its chats on my phone'); await ev(`document.querySelector('#venclave .v-list').scrollTop=0`); await tidy(); await both('claude-phone');
    assert.equal(await ev(`!!document.querySelector('${C('handed')}')`), false, 'no field before it is asked for');
    await click(C('handed make')); await until(() => made.length, 'the window opens'); await until(() => ev(`document.activeElement.getAttribute('data-control')==='handed'`), 'the field has the focus');
    await says('can\u2019t check whose it is'); await tidy(); await both('claude-phone-paste');
    await type('handed', 'sk-ant-api03-' + 'x'.repeat(40)); await key('Enter', 13); await says('It starts with sk-ant-oat'); assert(!fs.existsSync(file));
    await type('handed', LOGIN); await click('#venclave h2'); await nap(300); assert(!fs.existsSync(file), 'leaving the field saves nothing');
    await ev(`document.querySelector('${C('handed')}').value=''`); await click(C('handed save')); await until(() => ev(`!!document.querySelector('${C('handed make')}')`), 'an empty Save closes it'); assert(!fs.existsSync(file));
    await click(C('handed make')); await until(() => made.length === 2, 'the window opens again');
    await type('handed', LOGIN); await click(C('handed save')); await says('On from the next start of each chat.'); await tidy(); await both('claude-phone-on');
    assert(!fs.readFileSync(file, 'utf8').includes('fakeLogin')); assert(!sent.some(s => s.includes('fakeLogin')), 'it never goes back to the page');
    await click(C('handed delete')); await says('Off. The login is deleted.'); assert(!fs.existsSync(file));
    await click(C('remove')); await click(C('remove now')); await says('Other Claude is removed.');
    assert.deepEqual(fs.readdirSync(path.join(work, '.claude-2')), []);
    // Add a known one: only the key. A wrong one is said at the key, and typed again.
    await click(C('open codex')); await click(C('another')); await type('add name', 'Work');
    await type('add folder', process.env.CODEX_HOME); await click(C('send')); await says('That Codex folder is already in use.');
    await ev(`document.querySelector('[data-control="add folder"]').value = ''`);
    await type('add folder', path.join(work, "Sam's folder")); await click(C('send')); await says('Work is added.');
    await says("Sam''s folder'; codex login"); await says('Not signed in');
    await click(C('remove')); await click(C('remove now')); await says('Work is removed.');
    await click(C('add')); await says('These services cost money'); await tidy(); await both('add');
    await click(C('pick groq')); await says('An API key is a long password');
    await until(() => ev(`document.activeElement.getAttribute('data-control')==='add key'`), 'the key has the focus');
    assert.deepEqual(await ev(`Array.from(document.querySelectorAll('#venclave .v-list input')).map(i=>i.type)`), ['password']);
    await click(C('keys page')); await until(() => opened.length, 'the page for keys'); assert.deepEqual(opened, ['https://console.groq.com/keys']);
    await page.send('Input.insertText', { text: '' }); await type('add key', WRONG); await key('Enter', 13);
    await says('Groq doesn\u2019t take this key'.replace('\u2019', "'")); assert.equal(await ev(`document.querySelector('${C('add key')}').value`), ''); await both('key-wrong');
    await until(() => ev(`document.querySelector('${C('add key')}').getAttribute('aria-invalid')==='true' && document.activeElement.getAttribute('data-control')==='add key'`), 'the wrong field is marked');
    await type('add key', KEY); await click(C('send')); await says('Groq is added.'); await says('Ready \u00b7 3 models'); assert.match(await text('#venclave .v-heard'), /Groq is added/);
    assert(asked.every(a => a.startsWith('GET ')), 'only lists were asked for');

    // Its page: fields save when they are left, and typing survives a redraw.
    await click(C('another')); await type('add name', 'Other'); await type('add key', KEY); await click(C('send')); await says('Other is added.');
    assert.equal(await ev(`document.querySelector('${C('share')}').value`), '0');
    await click(C('remove')); await click(C('remove now')); await says('Other is removed.'); await click(C('open groq'));
    await click(C('name')); await key('End', 35); await page.send('Input.insertText', { text: ' fast' });
    await ev('__ClaudePluginsV2.render({plugins:[{name:"Providers",enabled:true,started:true}]})');
    assert.deepEqual(await ev(`[document.activeElement.value, document.activeElement.selectionStart]`), ['Groq fast', 9]);
    await key('Tab', 9); await says('\u2713 Saved'); assert.equal(await text('#venclave .v-part h3'), 'Groq fast');
    await type('share', '30'); await click('#venclave h2'); await until(() => JSON.parse(fs.readFileSync(path.join(data, 'ProviderList/groq.json'), 'utf8')).share === 30 || false, 'the share is saved').catch(async e => { console.log(fs.readFileSync(path.join(data, 'ProviderList/groq.json'), 'utf8')); throw e; });
    await click(C('model qwen4-32b')); await says('2 of 3 are in the model menu'); assert(!(await whole()).includes('Groq is added')); await ev(`document.querySelector('#venclave .v-list').scrollTop=0`); await tidy(); await both('one');
    // The key was refused later: in words, with what to do.
    fs.writeFileSync(path.join(data, 'ProviderKeys/groq.key'), WRONG);
    await click(C('check')); await says('Get a new one and paste it here'); await tidy(); await both('key-refused');
    assert.deepEqual([(await whole()).split('take this key').length - 1, (await whole()).includes('Key refused')], [1, false], 'said once'); assert.equal(await ev(`document.querySelector('${C('key')}').getAttribute('aria-invalid')`), 'true');
    await type('key', KEY); await key('Enter', 13); await until(async () => /Ready \u00b7 2 of 3 models/.test(await whole()), 'the new key works');
    assert.equal(await ev(`document.querySelector('${C('key')}').placeholder`), 'Saved. Type to replace');

    // Your own, with an address that isn't allowed, then one without a list.
    await click(C('back')); await click(C('add')); await click(C('pick own')); await says('Add your own'); await both('own');
    await type('add name', 'Home box'); await type('add url', 'http://example.com/v1'); await type('add key', KEY); await click(C('send')); await says('must start with https://');
    assert.equal(await ev(`document.querySelector('${C('add key')}').placeholder`), 'Typed. It is kept for this try.');
    gives = false; await ev(`document.querySelector('${C('add url')}').value=''`); await type('add url', at + '/own'); await key('Enter', 13);
    await says('How it talks'); await tidy(); await both('own-asks'); await type('add model', 'house-model'); await click(C('send')); await says('Home box is added.'); await says('Ready, not tested'); gives = true;
    // Left during its test: the answer that comes late leaves the next form alone, and is said in the list.
    await click(C('back')); await click(C('add')); await click(C('pick own')); await type('add name', 'Late one'); await type('add url', at + '/own/late/v1'); await click(C('send')); await until(() => late, 'it is asked');
    await click(C('back')); await click(C('pick own')); await type('add name', 'Next one'); late(); await until(async () => /Late one is added/.test(await text('#venclave .v-heard')), 'it is said');
    assert.deepEqual(await ev(`[document.querySelector('${C('add name')}').value, document.querySelector('${C('send')}').disabled]`), ['Next one', false]); assert(!(await whole()).includes('Late one'));
    await click(C('back')); await click(C('back')); await says('Late one'); await click(C('open late-one')); await click(C('remove')); await click(C('remove now')); await says('Late one is removed.');
    // A service with hundreds starts with a few, and the rest is found by typing.
    many = true; await click(C('add')); await click(C('pick openrouter')); await type('add key', KEY); await key('Enter', 13); await says('10 of 300 are in the model menu', 'few of many');
    await type('find', 'model-299'); await says('maker/model-299'); assert.equal(await ev(`document.querySelectorAll('#venclave .v-model').length`), 1); assert.equal(await ev(`document.activeElement.getAttribute('data-control')`), 'find');
    const slow = await ev(`(()=>{const t=performance.now();for(let i=0;i<5;i++)__ClaudePluginsV2.render({plugins:[]});return (performance.now()-t)/5})()`); assert(slow < 50, slow + ' ms to draw'); many = false;

    // The list, and a switch in it.
    await ev('__ClaudePluginsV2.render({plugins:[{name:"Providers",enabled:true,started:true}]})');
    await click(C('back')); await tidy(); await click(C('on home-box')); await until(() => ev(`document.querySelector('${C('on home-box')}').getAttribute('aria-checked')==='false' && !document.querySelector('${C('on home-box')}').disabled`), 'off'); await both('list');
    // Removing asks first, and says how many chats use it.
    for (const id of ['x', 'y', 'z']) sessions.set(...session(id, 'groq:llama-5-70b'));
    await click(C('check')); await nap(300); await ev(`document.querySelector('${C('open groq')}').focus()`); await key('Enter', 13);
    if (!(await whole()).includes('All providers')) await click(C('open groq'));
    await click(C('remove')); await says('3 chats use Groq fast'); await until(() => ev(`document.activeElement.getAttribute('data-control')==='keep'`), 'Cancel has the focus');
    await ev(`document.querySelector('.v-ask').scrollIntoView();0`); await both('remove'); await click(C('keep')); await until(async () => !(await whole()).includes('3 chats use'), 'cancelled');
    // What is picked in the model menu of an open chat reaches the app; a refusal is said, and an unknown model goes nowhere.
    const switched = [], settings = app.sessionModelSettings, was = settings.setModel;
    settings.setModel = async (...a) => { switched.push(a); if (a[0] === 'x') throw new Error('This chat is still working.'); };
    for (const [pick, chat] of [['groq:llama-5-70b', 'a'], ['made-up', 'a'], ['groq:llama-5-70b', 'x'], ['groq:llama-5-70b', 'far']]) { await until(async () => picks, 'it listens'); const answer = picks; picks = null; answer({ pick, chat }); }
    await until(() => told.length === 2, 'both refusals are said');
    assert.deepEqual(switched, [['a', 'groq:llama-5-70b'], ['x', 'groq:llama-5-70b']]); assert.deepEqual(told.map(n => n.text).sort(), ['Other providers work only in chats on this PC.', 'This chat is still working.']);
    settings.setModel = was;
    await click(C('remove')); await click(C('remove now')); await says('Groq fast is removed.'); assert(!fs.existsSync(path.join(data, 'ProviderKeys/groq.key')) && !(await ev(`!!document.querySelector('${C('open groq')}')`)));

    // A narrow window, and the keys alone: Tab stays in the panel.
    await page.send('Emulation.setDeviceMetricsOverride', { width: 420, height: 760, deviceScaleFactor: 1, mobile: false }); await nap(150);
    await tidy(); await roomy(); await page.shot('narrow-list'); await click(C('open openrouter')); await tidy(); await roomy(); await page.shot('narrow-one'); await click(C('back')); await click(C('add')); await click(C('pick own')); await tidy(); await roomy(); await page.shot('narrow-own');
    for (let i = 0; i < 25; i++) { await key('Tab', 9); assert(await ev(`document.querySelector('#venclave').contains(document.activeElement)`)); }
    // Every control has a name.
    assert.deepEqual(await ev(`Array.from(document.querySelectorAll('#venclave .v-list :is(button,input,select)')).filter(e=>!(e.getAttribute('aria-label')||e.textContent.trim())).length`), 0);
    // No key came back to the page, and none is in the log.
    assert(sent.length > 10 && !sent.join('').includes(KEY) && !sent.join('').includes(WRONG) && !(await ev('document.documentElement.outerHTML')).includes(KEY), 'a key came back');
    assert.deepEqual(logs, []);
    console.log('provider tab ok');
  } finally { await page.shot('last'); panel.stop({ electron: base }); if (entry.started) providers.stop(); await page.close(); service.close(); service.closeAllConnections(); fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
})().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
