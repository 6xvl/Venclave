// The moving background of the panel: it comes after the panel, goes with it, and the panel does without it when it has to.
const fs = require('fs'), path = require('path'), assert = require('assert/strict'), edge = require('./edge');
const P = path.join(__dirname, '../plugins/PluginsV2/'), files = ['mark.js', '../_core/Claude/Page/sidebar.js', '../_core/Claude/Page/messagebox.js', '../_core/icons.js', '../_core/stage.js', '../_core/sprites.js', 'look/scene.js', 'look/icons.js', 'themes.js', 'providers.js', 'voice.js', 'ui.js'];
assert(fs.readFileSync(P + 'index.js', 'utf8').includes(files.map(f => `'${f}'`).join(', ')), 'the plugin loads the same files');
const ui = '(function(){' + files.map(f => fs.readFileSync(P + f, 'utf8')).join('\n') + '\n})();';
const LIST = [{ name: 'Inbox', description: 'Chats', enabled: true, started: true, settings: [] }, { name: 'Unknown', description: 'Somebody else\'s', enabled: false, settings: [] }];

(async () => {
  for (const [name, before] of [['with a picture', 'HTMLCanvasElement.prototype.getContext=(was=>function(kind,o){return was.call(this,kind,kind==="webgl2"?{...o,failIfMajorPerformanceCaveat:false}:o)})(HTMLCanvasElement.prototype.getContext);WebGL2RenderingContext.prototype.getParameter=(was=>function(k){const v=was.call(this,k);return /swiftshader|basic render|llvmpipe|software/i.test(v)?"a card":v})(WebGL2RenderingContext.prototype.getParameter);'], ['without a graphics card', '/* as it is here */'], ['without WebGL', 'HTMLCanvasElement.prototype.getContext=(was=>function(kind,o){return kind==="webgl2"?null:was.call(this,kind,o)})(HTMLCanvasElement.prototype.getContext);'], ['with a drawing that fails', 'WebGL2RenderingContext.prototype.linkProgram=()=>{};HTMLCanvasElement.prototype.getContext=(was=>function(kind,o){return was.call(this,kind,kind==="webgl2"?{...o,failIfMajorPerformanceCaveat:false}:o)})(HTMLCanvasElement.prototype.getContext);WebGL2RenderingContext.prototype.getParameter=(was=>function(k){const v=was.call(this,k);return /swiftshader|basic render|llvmpipe|software/i.test(v)?"a card":v})(WebGL2RenderingContext.prototype.getParameter);']]) {
    const page = await edge(`<!doctype html><html data-mode=dark><meta charset=utf8><body><script>${before}${ui}</script>`), ev = page.ev, nap = ms => new Promise(r => setTimeout(r, ms));
    const until = async (what, e) => { for (let i = 0; i < 100; i++) { if (await ev(e)) return; await nap(50); } throw new Error('never: ' + what); };
    try {
      await ev(`__ClaudePluginsV2.render(${JSON.stringify({ plugins: LIST, themes: [], versions: { claude: '1.2.3', electron: '4', chromium: '5', node: '6' } })});__ClaudePluginsV2.open()`);
      assert.equal(await ev(`document.querySelectorAll('#venclave .v-stage').length`), 0, 'the panel is there first');
      if (name === 'with a picture') {
        await until('the picture', `!!document.querySelector('#venclave .v-live>.v-stage')`);
        await ev(`document.querySelector('.v-stage').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()`);
        await until('without a picture after the graphics card is gone', `!document.querySelector('.v-stage,.v-live')`);
      } else { await nap(1500); assert.equal(await ev(`document.querySelectorAll('.v-stage,.v-live').length`), 0, name); }
      assert.deepEqual(await ev(`[...document.querySelectorAll('.v-facts dd')].map(e=>e.textContent)`), ['1.2.3', '4', '5', '6']);
      assert.equal(await ev(`document.querySelectorAll('.v-card>.v-glyph path').length>1`), true, 'an unknown plugin has a picture too');
      const wind = `document.querySelector('#venclave [aria-label$=background]')`;
      assert.equal(await ev(`${wind}.click();${wind}.title`), 'Move the background'); assert.equal(await ev(`${wind}.click();${wind}.title`), 'Stop the background');
      await ev(`document.querySelector('[data-plugin=Unknown] [data-control=switch]').click()`); assert.deepEqual(await ev(`(()=>{let c,all=[];while(c=__ClaudePluginsV2.poll())all.push(c);return all.find(c=>c.type==='set')})()`), { type: 'set', name: 'Unknown', enabled: true });
      await ev(`document.querySelector('#venclave [aria-label=Close]').click();__ClaudePluginsV2.open();document.querySelector('#venclave [aria-label=Close]').click()`); await nap(900);
      assert.equal(await ev(`document.querySelectorAll('#venclave,.v-stage').length`), 0, 'closed before the picture came');
      console.log('ok ', name);
    } finally { await page.close?.(); }
  }
  // The general part alone, with a scene that counts: nothing goes on after the end, and one error is the end.
  const page = await edge(`<!doctype html><meta charset=utf8><body><div id=a style="width:300px;height:200px"></div><script>HTMLCanvasElement.prototype.getContext=(was=>function(k,o){const g=was.call(this,k,{...o,failIfMajorPerformanceCaveat:false});(window.made||=[]).push(g);return g})(HTMLCanvasElement.prototype.getContext);WebGL2RenderingContext.prototype.getParameter=()=>'a card';
    ${fs.readFileSync(path.join(P, '../_core/Claude/Page/messagebox.js'), 'utf8')}
    ${fs.readFileSync(path.join(P, '../_core/stage.js'), 'utf8')};window.n={rests:0,draws:0};window.go=(bad,long)=>Stage.run(a,{live:on=>n.live=on,build:async s=>{for(let i=0;i<long;i++){await s.rest();n.rests++}return{draw(){n.draws++;if(bad&&n.draws>3)throw new Error('bad')}}}})</script>`), nap = ms => new Promise(r => setTimeout(r, ms));
  try {
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await page.ev('window.s=go(false,1e6);0'); await nap(200); await page.ev('s.stop();0'); await nap(100); const at = await page.ev('n.rests'); assert(at > 0); await nap(300);
    assert.equal(await page.ev('n.rests'), at, 'closed while it was made: that work ends'); assert.equal(await page.ev('made.every(g=>g.isContextLost())'), true, 'and its memory is given back');
    await page.ev('window.s=go(false,1e6);0'); await nap(100); await page.ev(`a.style.width='320px';0`); await nap(400); assert.equal(await page.ev('made.filter(g=>!g.isContextLost()).length'), 1, 'one at a time after another size'); await page.ev('s.stop();0');
    await page.ev('n.draws=0;window.s=go(true,1);0'); await nap(500); assert.deepEqual(await page.ev('[n.draws,n.live,document.querySelectorAll("canvas").length]'), [4, false, 0], 'an error in a frame is the end'); assert.equal(await page.ev('made.every(g=>g.isContextLost())'), true);
    console.log('ok  nothing is left behind');
  } finally { await page.close?.(); }
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
