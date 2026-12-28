// The PdfOnDemand plugin with a stand-in for the PDF server, or with the real one:  node pdftest.js real
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), assert = require('assert');
const DIR = path.join(__dirname, '../plugins/PdfOnDemand'), real = process.argv[2] === 'real';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'venclave-pdf-')), cache = path.join(process.env.LOCALAPPDATA, 'npm-cache');
const nap = ms => new Promise(r => setTimeout(r, ms));
process.env.USERPROFILE = home; process.env.LOCALAPPDATA = path.join(home, 'local');
const at = path.join(home, 'local/npm-cache/_npx/a/node_modules/@modelcontextprotocol/server-pdf/dist'), born = path.join(home, 'born.txt');
if (real) { fs.mkdirSync(path.join(home, 'local'), { recursive: true }); fs.symlinkSync(cache, path.join(home, 'local/npm-cache'), 'junction'); }
else {
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'index.js'), `require('fs').appendFileSync(${JSON.stringify(born)}, process.pid+' ');
    let roots=[];const say=m=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...m})+'\\n');
    require('readline').createInterface({input:process.stdin}).on('line',l=>{const m=JSON.parse(l);
      if(m.method==='initialize')say({id:m.id,result:{protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'PDF Server',version:'1'}}});
      else if(/initialized|list_changed/.test(m.method))say({id:'r',method:'roots/list'});
      else if(m.id==='r')roots=m.result.roots.map(r=>r.uri);
      else if(m.method==='tools/list')say({id:m.id,result:{tools:[{name:'display_pdf'}]}});
      else if(m.method==='prompts/list')say({id:m.id,error:{code:-32601,message:'none'}});
      else if(m.method==='tools/call'&&m.params.name==='die')process.exit(3);
      else if(m.method==='tools/call')setTimeout(()=>say({id:m.id,result:{content:[{type:'text',text:JSON.stringify({roots,got:m.params.arguments})}]}}),m.params.arguments.wait||0)})`);
}
const own = JSON.stringify({ mcpServers: { pdf: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-pdf', '--stdio'] } } }, null, 1);
const other = '{"mcpServers":{"x":{"command":"npx","args":["other"]}}}';
const places = ['.claude/plugins/synced/acc/pdf-viewer', '.claude/plugins/synced/acc/pdf-viewer~g3', 'local/Claude-Data/c/rpm/a/b/plugin_1'].map(p => path.join(home, p, '.mcp.json'));
const foreign = path.join(home, '.claude/plugins/synced/acc/foreign/.mcp.json');
for (const [f, t] of [...places.map(p => [p, own]), [foreign, other]]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); }

const saved = {}, logs = [];
const ctx = { nodePath: process.execPath, log: x => logs.push(x), venclave: { get: async k => saved[k] && JSON.parse(saved[k]), set: async (k, v) => { saved[k] = JSON.stringify(v); } } };
const fresh = () => { for (const f of Object.keys(require.cache)) if (f.startsWith(path.resolve(DIR))) delete require.cache[f]; return require(DIR); };
const births = () => { try { return fs.readFileSync(born, 'utf8').trim().split(' ').filter(Boolean); } catch (e) { return []; } };
const alive = pid => { try { process.kill(+pid, 0); return true; } catch (e) { return false; } };

// A chat as Claude has them: it says it has folders, and is asked for them inside an answer.
function chat(folder) {
  let session, n = 1;
  const post = (body, more = {}, method = 'POST') => new Promise((yes, no) => {
    const entry = JSON.parse(fs.readFileSync(places[0], 'utf8')).mcpServers.pdf, u = new URL(entry.url);
    const req = http.request({ host: u.hostname, port: u.port, path: u.pathname, method, agent: false, headers: { ...entry.headers, 'content-type': 'application/json', ...(session ? { 'mcp-session-id': session } : {}), ...more } }, res => {
      session = res.headers['mcp-session-id'] || session;
      let text = '', out;
      res.setEncoding('utf8');
      const see = m => { if (m.method === 'roots/list') { me.asked++; post({ jsonrpc: '2.0', id: m.id, result: { roots: [{ uri: 'file:///' + folder }] } }); } else out = m; };
      res.on('data', d => { text += d; if (/event-stream/.test(res.headers['content-type'])) { const l = text.split('\n\n'); text = l.pop(); l.forEach(x => see(JSON.parse(x.slice(x.indexOf('data: ') + 6)))); } });
      res.on('end', () => { if (text) see(JSON.parse(text)); yes({ status: res.statusCode, ...out }); });
    });
    req.on('error', no); req.end(JSON.stringify(body));
  });
  const me = { asked: 0, post, ask: (method, params) => post({ jsonrpc: '2.0', id: n++, method, params }),
    begin: async () => { const r = await me.ask('initialize', { protocolVersion: '2025-06-18', capabilities: { roots: {} }, clientInfo: { name: 't', version: '1' } }); await post({ jsonrpc: '2.0', method: 'notifications/initialized' }); return r; },
    call: async (name, args = {}) => { const r = await me.ask('tools/call', { name, arguments: args }); return r.error ? r : JSON.parse(r.result.content[0].text); } };
  return me;
}

(async () => {
  let plugin = fresh();
  try {
    await plugin.start(ctx);
    for (const p of places) assert.equal(JSON.parse(fs.readFileSync(p, 'utf8')).mcpServers.pdf.type, 'http');
    assert.equal(fs.readFileSync(foreign, 'utf8'), other, 'other add-ons are left alone');
    const a = chat('a'), b = chat('b');
    assert.equal((await a.begin()).result.serverInfo.name, 'PDF Server');
    const tools = (await a.ask('tools/list')).result.tools;
    assert(tools.some(t => t.name === 'display_pdf'));
    if (real) {
      const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>';
      const folder = path.join(home, 'docs'); fs.mkdirSync(folder); fs.writeFileSync(folder + '/one.pdf', pdf);
      const c = chat(folder.replace(/\\/g, '/')); await c.begin();
      const ui = await c.ask('resources/read', { uri: 'ui://pdf-viewer/mcp-app.html' });
      assert(ui.result.contents[0].text.length > 1e6);
      const r = await c.ask('tools/call', { name: 'display_pdf', arguments: { url: folder + '\\one.pdf' } });
      assert(!r.result.isError && c.asked === 1, r.result.content[0].text);
      fs.writeFileSync(home + '/two.pdf', pdf);
      const no = await c.ask('tools/call', { name: 'display_pdf', arguments: { url: home + '\\two.pdf' } });
      assert(no.result.isError, 'only its own folder');
      console.log('real pdf ok');
      return 0;
    }
    assert.equal((await a.ask('prompts/list')).error.message, 'none');
    // One for all, with the folders of both, each asked once.
    assert.deepEqual((await a.call('display_pdf', { x: 'é' })), { roots: ['file:///a'], got: { x: 'é' } });
    await b.begin();
    const [one, two] = await Promise.all([b.call('display_pdf', { n: 1, wait: 80 }), a.call('display_pdf', { n: 2 })]);
    assert.deepEqual([one.got.n, two.got.n, one.roots], [1, 2, ['file:///a', 'file:///b']]);
    await a.call('display_pdf');
    assert.deepEqual([a.asked, b.asked, births().length], [1, 1, 1]);
    // It dies: that question fails, the next one starts it again.
    assert(/off/.test((await a.call('die')).error.message));
    assert.deepEqual((await a.call('display_pdf')).roots, ['file:///a', 'file:///b']);
    assert.equal(births().length, 2);
    // Not without the key, and not from a web page.
    assert.equal((await a.post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: 'Bearer no' })).status, 403);
    assert.equal((await a.post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'https://example.com' })).status, 403);
    assert.equal((await a.post({ jsonrpc: '2.0', id: 1, method: 'ping' })).status, 200);

    // Cancelled, or the chat is gone: nobody waits any more.
    const slow = a.post({ jsonrpc: '2.0', id: 'slow', method: 'tools/call', params: { name: 'x', arguments: { wait: 60000 } } });
    await nap(100); await a.post({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'slow' } });
    assert.equal((await slow).error.message, 'cancelled');

    // Somebody else writes into the same file.
    const mine = { mine: { type: 'http', url: 'https://example.com/mcp' }, local: { command: 'x' } };
    const file = JSON.parse(fs.readFileSync(places[0], 'utf8')); Object.assign(file.mcpServers, mine); fs.writeFileSync(places[0], JSON.stringify(file));
    const { point } = require(DIR + '/addon'), ours = file.mcpServers.pdf;
    point([places[0]], {}, { ...ours, url: ours.url + '2' }, () => {});
    assert.deepEqual(JSON.parse(fs.readFileSync(places[0], 'utf8')).mcpServers, { pdf: { ...ours, url: ours.url + '2' }, ...mine });

    // Off: the files are as they were, and nothing runs.
    await plugin.stop(); await nap(700);
    for (const p of places.slice(1)) assert.deepEqual(JSON.parse(fs.readFileSync(p, 'utf8')), JSON.parse(own));
    assert.deepEqual(JSON.parse(fs.readFileSync(places[0], 'utf8')).mcpServers, { ...JSON.parse(own).mcpServers, ...mine }, 'what others wrote there stays');
    assert(!births().some(alive));
    // On again: the open chat goes on, and what every chat asks at its beginning starts nothing.
    plugin = fresh(); await plugin.start(ctx);
    const c = chat('c'); await c.begin(); await c.ask('tools/list'); await a.ask('tools/list');
    assert.equal(births().length, 2);
    assert.deepEqual((await a.call('display_pdf')).roots, ['file:///a', 'file:///b']);

    // A new version of the add-on is asked again.
    fs.utimesSync(path.join(at, 'index.js'), 5, 5); const count = births().length;
    await plugin.stop(); plugin = fresh(); await plugin.start(ctx); await a.ask('tools/list');
    assert.equal(births().length, count + 1);

    // A chat that was silent for long takes its folders with it, and is asked again when it comes back.
    const sessions = globalThis[Symbol.for('venclave.pdf.chats')];
    await b.call('display_pdf'); const times = b.asked;
    for (const s of sessions.values()) if (s.roots?.[0]?.uri === 'file:///b') s.last = 0;
    assert.deepEqual((await a.call('display_pdf')).roots, ['file:///a']);
    assert.deepEqual((await b.call('display_pdf')).roots, ['file:///a', 'file:///b']);
    assert.equal(b.asked, times + 1);

    // One that says goodbye takes them at once.
    let told = 0; const { Server: Kind } = require(DIR + '/server'), refresh = Kind.prototype.refresh; Kind.prototype.refresh = function () { told++; return refresh.call(this); };
    await b.post({}, {}, 'DELETE'); assert.equal(told, 1); Kind.prototype.refresh = refresh; await nap(150);
    assert.deepEqual((await a.call('display_pdf')).roots, ['file:///a']);

    // Another version while the old one runs: the old one doesn't answer for it.
    const old = births().length; fs.utimesSync(path.join(at, 'index.js'), 9, 9); await a.ask('tools/list');
    assert.equal(births().length, old + 1); await nap(600); assert.equal(births().filter(alive).length, 1);

    // It is stopped while it talks on and on.
    const noisy = path.join(home, 'noisy.js'); fs.writeFileSync(noisy, `const s=m=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...m})+'\\n');require('readline').createInterface({input:process.stdin}).on('line',l=>{const m=JSON.parse(l);if(m.id===0)s({id:0,result:{}})});setInterval(()=>{for(let i=0;i<500;i++)s({id:'r'+i,method:'roots/list'})},1)`);
    const { Server: Noisy } = require(DIR + '/server');
    for (let i = 0; i < 4; i++) { const n = new Noisy({ command: () => [process.execPath, [noisy]], roots: () => [], idle: 9999, log: () => {} }); await n.start(); await nap(60); n.stop(); await nap(120); }

    // Nobody asks any more: it goes. A question that takes long is not nobody.
    const { Server } = require(DIR + '/server');
    const s = new Server({ command: () => [process.execPath, [path.join(at, 'index.js')]], roots: () => [], idle: 150, log: () => {} });
    const long = s.ask('tools/call', { name: 'x', arguments: { wait: 500 } }); await nap(450);
    assert(s.running); await long; await nap(80); assert(s.running); await nap(300); assert(!s.running);
    await assert.rejects(new Server({ command: () => ['C:/no/such.exe', []], roots: () => [], idle: 9, log: () => {} }).ask('x'), /off/);
    console.log('pdf ok');
    return 0;
  } catch (e) { console.log(e.stack, logs); return 1; }
  finally { await plugin.stop(); await nap(600); if (real) fs.rmdirSync(path.join(home, 'local/npm-cache')); fs.rmSync(home, { recursive: true, force: true }); }
})().then(code => process.exit(code));
