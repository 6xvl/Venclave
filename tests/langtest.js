// Runs the real plugin host in Node with a stand-in for Electron, on a throwaway folder.
// node langtest.js [name of one test]
const fs = require('fs'), path = require('path'), { EventEmitter } = require('events'), assert = require('assert');
const TOOLS = path.join(__dirname, '..'), X = path.join(TOOLS, 'examples');
const base = path.join(require('os').tmpdir(), 'venclave-langtest-' + process.pid); fs.rmSync(base, { recursive: true, force: true });
const V = path.join(base, 'Venclave'), P = path.join(V, 'plugins');
fs.mkdirSync(P, { recursive: true }); fs.mkdirSync(path.join(base, 'root/loader'), { recursive: true });
fs.cpSync(TOOLS + '/src/tools', path.join(base, 'root/tools'), { recursive: true });
fs.writeFileSync(V + '/config.json', JSON.stringify({ nodePath: process.execPath, blood: JSON.parse(fs.readFileSync(process.env.APPDATA + '/Venclave/config.json', 'utf8')).blood }));
process.env.APPDATA = base;
class WC extends EventEmitter {
  constructor(url) { super(); this.url = url; this.css = new Map(); this.n = 0; }
  getURL() { return this.url; } isDestroyed() { return !!this.dead; }
  async insertCSS(s) { const k = 'k' + ++this.n; this.css.set(k, s); return k; }
  async removeInsertedCSS(k) { this.css.delete(k); }
  async executeJavaScript(c) { return vm(c); }
}
const vm = c => new Function('document', 'return ' + c)({ title: 'Claude é 🩸' });
const page = new WC('https://claude.ai/x'), other = new WC('file:///settings');
const app = new EventEmitter(), notes = [];
const electron = { app, webContents: { getAllWebContents: () => [page, other] }, Notification: class { constructor(o) { this.o = o; } show() { notes.push(this.o); } } };
const M = require('module'), load = M._load; M._load = (r, ...a) => r === 'electron' ? electron : load(r, ...a);
const put = (n, files) => { fs.mkdirSync(path.join(P, n), { recursive: true }); for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(P, n, f), t); };
const LOG = path.join(base, 'root/loader/plugins.log'), logs = () => { try { return fs.readFileSync(LOG, 'utf8'); } catch (e) { return ''; } };
const until = async (what, f, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('never happened: ' + what); await new Promise(r => setTimeout(r, 30)); } };
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };
const src = fs.readFileSync(TOOLS + '/src/tools/plugin-host.js', 'utf8');
(async () => {
  await new Function('require', '__venclaveRoot', src)(require, path.join(base, 'root'));
  const host = globalThis.__claudePlugins, one = n => host.list().find(p => p.name === n);
  const on = async n => { await host.setEnabled(n, true); return host.status(n); };
  const tests = {
    async 'custom prompt: a changed or removed file counts at once'() {
      fs.copyFileSync(TOOLS + '/plugins/_api.js', path.join(P, '_api.js')); fs.cpSync(TOOLS + '/plugins/CustomPrompt', path.join(P, 'CustomPrompt'), { recursive: true });
      const file = path.join(P, 'CustomPrompt/custom_system_prompt.txt'), text = key => (one('CustomPrompt').settings.find(s => s.key === key) || {}).value;
      fs.writeFileSync(file, 'Hello\n\n# Memory\nold'); assert((await on('CustomPrompt')).started); assert.equal(text('memoryText'), '# Memory\nold');
      fs.writeFileSync(file, 'Hello\n\n# Memory\nnew words'); await until('the new text', () => text('memoryText') === '# Memory\nnew words');
      fs.rmSync(file); await until('no text', () => text('memoryText') === undefined); await host.setEnabled('CustomPrompt', false);
    },
    async 'every language: page, css, saved value, title, off again'() {
      const all = fs.readdirSync(X).filter(n => n !== 'HelloNotices'); for (const n of all) fs.cpSync(path.join(X, n), path.join(P, n), { recursive: true });
      const T = Date.now();
      for (const n of all) {
        const t = Date.now(), s = await on(n), took = Date.now() - t; assert(s.started && !s.error, n + ': ' + s.error); assert(s.description, n + ' has no description');
        await until(n + ' css', () => page.css.size === 1); assert.match([...page.css.values()][0], /body \{ accent-color: (orange|#d97757) \}\s*$/, n); assert.equal(other.css.size, 0);
        if (!/Theme/.test(n)) {
          await until(n + ' first start', () => logs().includes(n + ': start number 1\n'));
          if (!/TypeScript/.test(n)) { page.css.clear(); page.emit('dom-ready'); await until(n + ' title', () => logs().includes(n + ': page: Claude é 🩸')); }
        }
        const pid = s.plugin && s.plugin.process;
        await host.setEnabled(n, false); await until(n + ' css gone', () => page.css.size === 0); if (pid) await until(n + ' process gone', () => !alive(pid));
        if (!/Theme/.test(n)) { await on(n); await until(n + ' second start', () => logs().includes(n + ': start number 2\n')); await host.setEnabled(n, false); }
        console.log('   ', n.padEnd(16), s.language.padEnd(11), 'started in', took, 'ms');
      }
    },
    async 'timers tick and stop'() {
      put('Tick', { 'index.lua': 'local n=0\nvenclave.every(0.1,function() n=n+1 print("tick "..n) end)' }); await on('Tick'); await until('tick 3', () => logs().includes('tick 3'));
      await host.setEnabled('Tick', false); const n = logs().length; await new Promise(r => setTimeout(r, 400)); assert.equal(logs().length, n);
    },
    async 'mistakes are named, and nothing stays behind'() {
      put('BadLua', { 'index.lua': 'venclave.css("a{}")\nlocal x = nil\nprint(x.y)' }); put('BadPy', { 'index.py': 'import venclave\nvenclave.css("a{}")\n1/0' }); put('BadTs', { 'index.ts': 'const = 3' }); put('BadJson', { 'index.lua': '', 'plugin.json': '{' }); put('BadCall', { 'index.py': 'import venclave\nvenclave.js(5)' });
      for (const [n, want] of [['BadLua', /index a nil value/], ['BadPy', /ZeroDivisionError/], ['BadTs', /./], ['BadJson', /plugin\.json/], ['BadCall', /js: code must be text/]]) { const s = await on(n); assert(!s.started && want.test(s.error || ''), n + ': ' + s.error); }
      await until('css gone', () => page.css.size === 0);
    },
    async 'a crash is reported while others run on'() {
      put('Fine', { 'index.py': 'import venclave' }); put('Crash', { 'index.py': 'import venclave, os\nvenclave.css("a{}")\n@venclave.every(0.2)\ndef f(): os._exit(3)' });
      await on('Fine'); await on('Crash'); await until('crash seen', () => /ended by itself \(code 3\)/.test(one('Crash').error || '')); assert(!one('Crash').started && one('Fine').started); await until('css gone', () => page.css.size === 0);
    },
    async 'an endless loop is ended, and Claude is not held up'() {
      put('Hang', { 'index.lua': 'venclave.every(0.2, function() while true do end end)' }); const s = await on('Hang'); assert(s.started, s.error); let worst = 0, last = Date.now(); const t = setInterval(() => { worst = Math.max(worst, Date.now() - last); last = Date.now(); }, 10);
      await until('hang ended', () => /no answer to "timer"/.test(one('Hang').error || ''), 13000); clearInterval(t); await until('gone', () => !alive(s.plugin.process)); assert(worst < 200, 'held up ' + worst); console.log('    longest hold-up of Claude:', worst, 'ms');
    },
    async 'a hanging plugin can still be switched off quickly'() {
      put('Hang2', { 'index.py': 'import venclave\n@venclave.every(0.1)\ndef f():\n  while True: pass' }); const t0 = Date.now(), s = await on('Hang2'); assert(s.started, s.error); console.log('    switched on in', Date.now() - t0, 'ms'); await new Promise(r => setTimeout(r, 500)); const t = Date.now(); await host.setEnabled('Hang2', false); assert(Date.now() - t < 3500, 'took ' + (Date.now() - t)); await until('gone', () => !alive(s.plugin.process));
    },
    async 'odd names, printing, input and big texts'() {
      put('Übung & Co', { 'index.py': 'import venclave, sys\nprint(\'{"id":1,"call":"css","args":["x"]}\')\nsys.stdout.write("{half")\ntry: input()\nexcept EOFError: pass\nvenclave.set("__proto__", 5)\nvenclave.set("t", "ä"*300000)\nassert venclave.get("t") == "ä"*300000\nassert venclave.get("__proto__") == 5 and venclave.get("toString") is None\nvenclave.log("all fine")' });
      const s = await on('Übung & Co'); assert(s.started, s.error); assert(logs().includes('all fine')); assert(![...page.css.values()].includes('x'), 'printed text was taken for a call'); await until('css of the broken ones gone', () => page.css.size === 0); await host.setEnabled('Übung & Co', false);
    },
    async 'a broken plugin is not tried again by another switch, but by an edit'() {
      const tries = () => logs().split('start failed Broken').length - 1;
      put('Broken', { 'index.lua': 'error("no")' }); put('Other', { 'index.lua': '' }); await on('Broken'); await on('Other'); await host.setEnabled('Other', false); assert.equal(tries(), 1);
      put('Broken', { 'index.lua': 'print("mended")' }); await until('mended', () => one('Broken').started && !one('Broken').error); await host.setEnabled('Broken', false);
    },
    async 'settings: declared once, checked, saved, and the same in every language'() {
      const about = JSON.stringify({ description: 'x', uses: ['css'], settings: { color: { type: 'color' }, size: { type: 'number', default: 14, min: 10, max: 24 }, loud: { type: 'switch' }, mode: { type: 'choice', options: ['a', 'b'] } } });
      put('SLua', { 'plugin.json': about, 'index.lua': 'print("got "..venclave.setting("color").." "..tostring(venclave.setting("size")).." "..tostring(venclave.setting("loud")).." "..venclave.setting("mode"))\nlocal ok, e = pcall(venclave.notify, "x") print(tostring(ok))' });
      put('SPy', { 'plugin.json': about, 'index.py': 'import venclave as v\nprint("got", v.setting("color"), v.setting("size"), str(v.setting("loud")).lower(), v.setting("mode"))\ntry: v.notify("x")\nexcept Exception as e: print("refused", e)' });
      put('SJs', { 'index.js': "module.exports={uses:['css'],settings:" + JSON.stringify(JSON.parse(about).settings) + ",async start({venclave:v}){v.log(['got',await v.setting('color'),await v.setting('size'),await v.setting('loud'),await v.setting('mode')].join(' '));await v.notify('x').catch(e=>v.log('refused '+e.message))}}" });
      const n = notes.length;
      for (const p of ['SLua', 'SPy', 'SJs']) {
        const s = await on(p); assert(s.started, s.error); await until(p + ' defaults', () => logs().includes(p + ': got #d97757 14 false a')); assert.equal(s.settings.length, 4);
        await assert.rejects(host.setSetting(p, 'size', 99), /at most 24/); await assert.rejects(host.setSetting(p, 'size', '12'), /number/); await assert.rejects(host.setSetting(p, 'nope', 1), /no setting/);
        await host.setSetting(p, 'size', 20); await host.setSetting(p, 'loud', true); await host.setSetting(p, 'mode', 'b'); await until(p + ' chosen', () => logs().includes(p + ': got #d97757 20 true b')); await host.setEnabled(p, false);
        assert.equal(one(p).settings.find(x => x.key === 'size').value, 20);
      }
      assert.equal(notes.length, n, 'notify got past "uses"'); assert(logs().includes('SPy: refused') && logs().includes('SJs: refused') && logs().includes('SLua: false'));
      fs.writeFileSync(path.join(V, 'data/SLua.settings.json'), '{"size":"big","mode":"b"}'); assert.deepEqual(one('SLua').settings.map(x => x.value), ['#d97757', 14, false, 'b']);
    },
    async 'mistakes in plugin.json are named'() {
      for (const [i, [json, want]] of [[{ colour: 1 }, /no "colour"/], [{ uses: ['fly'] }, /can't have "fly"/], [{ settings: { a: { type: 'date' } } }, /needs a type/], [{ settings: { a: { type: 'number', min: 5, default: 1 } } }, /default must be at least 5/], [{ settings: { a: { type: 'choice' } } }, /options/], [{ settings: { '__a': { type: 'text' } } }, /needs a name/], [[], /must be/]].entries()) {
        put('Schema' + i, { 'index.lua': '', 'plugin.json': JSON.stringify(json) }); const s = await on('Schema' + i); assert(!s.started && want.test(s.error || ''), i + ': ' + s.error);
      }
      put('Schema0', { 'plugin.json': '{}' }); await until('fixed one runs', () => one('Schema0').started);
    },
    async 'a flood neither holds up Claude nor fills the disk'() {
      put('Flood', { 'index.py': 'import venclave, threading\ndef f():\n  while True: print("x"*50)\nthreading.Thread(target=f, daemon=True).start()' }); const s = await on('Flood'); assert(s.started, s.error);
      const from = logs().length, cpu = process.cpuUsage(); let worst = 0, last = Date.now(); const t = setInterval(() => { worst = Math.max(worst, Date.now() - last); last = Date.now(); }, 5); await new Promise(r => setTimeout(r, 3000)); clearInterval(t);
      const used = process.cpuUsage(cpu), busy = Math.round((used.user + used.system) / 30000), grew = logs().length - from; console.log('    longest hold-up of Claude:', worst, 'ms, busy', busy, '% of the time, log grew', grew, 'characters in 3 s'); assert(worst < 500, 'held up ' + worst); assert(busy < 25, 'busy ' + busy); assert(grew < 300000, 'log grew ' + grew);
      const off = Date.now(); await host.setEnabled('Flood', false); assert(Date.now() - off < 3500); await until('gone', () => !alive(s.plugin.process));
    },
    async 'files a plugin writes do not reload it, and a folder that keeps changing stops it'() {
      const starts = n => logs().split('] ').join('').split(' started ' + n + '\n').length - 1;
      put('Writes', { 'index.py': 'import time\nopen("last.txt", "w").write(str(time.time()))' }); await on('Writes'); await new Promise(r => setTimeout(r, 2500)); assert.equal(starts('Writes'), 1); assert(fs.existsSync(path.join(V, 'data/Writes/last.txt'))); await host.setEnabled('Writes', false);
      put('Loop', { 'index.py': 'import os, time\nopen(os.path.join(os.path.dirname(__file__), "last.txt"), "w").write(str(time.time()))' }); await on('Loop'); await until('stopped', () => /keeps changing/.test(one('Loop').error || ''), 25000); assert(!one('Loop').started && starts('Loop') <= 11, starts('Loop')); await host.setEnabled('Loop', false);
    },
    async 'a crash shows at once although its child lives on, and stopping ends the child'() {
      const child = 'import venclave, subprocess, sys, os\np = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(20)"])\nvenclave.set("pid", p.pid)\n';
      const pid = n => JSON.parse(fs.readFileSync(path.join(V, 'data', n + '.json'))).pid;
      put('Parent', { 'index.py': child + '@venclave.every(0.2)\ndef f(): os._exit(3)' }); await on('Parent'); const t = Date.now(); await until('crash seen', () => /code 3/.test(one('Parent').error || ''), 3000); console.log('    seen after', Date.now() - t, 'ms'); const off = Date.now(); await host.setEnabled('Parent', false); assert(Date.now() - off < 2000); try { process.kill(pid('Parent')); } catch (e) {}
      put('Stuck', { 'index.py': child + '@venclave.every(0.1)\ndef f():\n  while True: pass' }); await on('Stuck'); await new Promise(r => setTimeout(r, 400)); await host.setEnabled('Stuck', false); await until('child gone', () => !alive(pid('Stuck')), 4000);
    },
    async 'a slow start holds up nobody else'() {
      put('Slow', { 'index.js': 'module.exports={start:()=>new Promise(r=>setTimeout(r,4000)),stop(){}}' }); put('Quick', { 'index.lua': '' }); const slow = on('Slow'); await new Promise(r => setTimeout(r, 100)); const t = Date.now(); assert((await on('Quick')).started); await host.reload('Quick'); assert(Date.now() - t < 2500, 'waited ' + (Date.now() - t));
      put('Quick', { 'index.lua': 'print("edited meanwhile")' }); await until('edit seen', () => logs().includes('edited meanwhile'), 2500); assert((await slow).started); await host.setEnabled('Slow', false);
      put('Off', { 'index.lua': '', 'plugin.json': '{"settings":{"a":{"type":"switch"}}}' }); const again = on('Slow'); await new Promise(r => setTimeout(r, 100)); const u = Date.now(); await host.setSetting('Off', 'a', true); assert(Date.now() - u < 500, 'saving waited ' + (Date.now() - u)); await again; await host.setEnabled('Slow', false);
    },
    async 'a mended plugin.json is noticed although the list was read in between'() {
      put('Mend', { 'index.lua': '', 'plugin.json': '{' }); await on('Mend'); assert(one('Mend').error); await new Promise(r => setTimeout(r, 1500)); put('Mend', { 'plugin.json': '{}' }); host.list(); await until('mended', () => one('Mend').started && !one('Mend').error, 4000);
    },
    async 'a mistake in plugins.json loses no choice'() {
      const f = path.join(V, 'plugins.json'); put('DefOn', { 'index.lua': '', 'plugin.json': '{"defaultEnabled":true}' }); put('Mine', { 'index.lua': '' }); put('Third', { 'index.lua': '' });
      await host.setEnabled('DefOn', false); await on('Mine'); const good = fs.readFileSync(f, 'utf8'), bad = good.replace(/\}\s*$/, ',}'); fs.writeFileSync(f, bad);
      await new Promise(r => setTimeout(r, 1500)); assert(!one('DefOn').started && one('Mine').started); await assert.rejects(host.setEnabled('Third', true), /has a mistake/); assert.equal(fs.readFileSync(f, 'utf8'), bad);
      fs.writeFileSync(f, good); assert((await on('Third')).started); fs.chmodSync(f, 0o444); try { await assert.rejects(host.setEnabled('Third', false), /could not be written/); assert(one('Third').started && one('Third').enabled); } finally { fs.chmodSync(f, 0o666); } await host.setEnabled('Mine', false); await host.setEnabled('Third', false);
    },
    async 'Lua stays inside'() {
      put('Jail', { 'index.lua': 'for _, n in ipairs({"io","package","require","dofile","loadfile","debug"}) do assert(_G[n] == nil, n) end for k in pairs(os) do print("os."..k) end assert(os.execute == nil and os.remove == nil and os.exit == nil and os.getenv == nil) print("inside "..type(os.time()))' }); const s = await on('Jail'); assert(s.started, s.error); assert(logs().includes('Jail: inside number'));
    },
    async 'saving a file reloads it'() {
      put('Edit', { 'index.lua': 'print("one")' }); await on('Edit'); await until('one', () => logs().includes('Edit: one')); put('Edit', { 'index.lua': 'print("two")' }); await until('two', () => logs().includes('Edit: two')); await until('running', () => one('Edit').started);
    },
    async 'JavaScript plugins that exist today still work'() {
      put('Old', { 'index.js': "module.exports={name:'Old',description:'old',defaultEnabled:true,start(ctx){if(!ctx.electron||!ctx.pluginDir||!ctx.log||!ctx.app)throw new Error('ctx');this.x=1;return ()=>ctx.log('cleaned')},status(){return {x:this.x}}}" });
      await host.sync(); assert.equal(host.status('Old').plugin.x, 1); await host.setEnabled('Old', false); assert(logs().includes('Old: cleaned'));
    },
  };
  let bad = 0; for (const [n, f] of Object.entries(tests)) { if (process.argv[2] && !n.includes(process.argv[2])) continue; const t = Date.now(); try { await f(); console.log('ok  ', n, Date.now() - t, 'ms'); } catch (e) { bad++; console.log('FAIL', n, '\n    ', e.message.slice(0, 500)); } }
  for (const p of host.list()) if (p.started) await host.setEnabled(p.name, false);
  console.log(bad ? bad + ' failed' : 'all passed'); if (bad) console.log(logs().split('\n').slice(-14).join('\n').slice(0, 2500)); if (!bad) try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) {} process.exit(bad ? 1 : 0);
})();
