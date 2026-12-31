// Venclave's row in Claude's sidebar: there when Claude's own row is, and cheap to look for when it isn't.   node rowtest.js
const fs = require('fs'), path = require('path'), assert = require('assert'), edge = require('./edge');
const P = path.join(__dirname, '../plugins/PluginsV2/');
const ui = '(function(){' + ['../_core/Claude/Page/sidebar.js', '../_core/Claude/Page/messagebox.js', 'mark.js', 'themes.js', 'providers.js', 'ui.js'].map(f => fs.readFileSync(P + f, 'utf8')).join('\n') + '\n})();';
const row = '<li><button>Plugins</button></li>';
(async () => {
  const page = await edge(`<!doctype html><meta charset=utf8><body><ul id=side></ul><div id=chat>${'<button>Copy</button>'.repeat(300)}</div>`);
  try {
    // Every search asks for all buttons once.
    await page.ev(`window.searches=0;const q=document.querySelectorAll;document.querySelectorAll=function(s){if(/^button, a/.test(s))searches++;return q.apply(this,arguments)};0`);
    await page.ev(ui + ';0');
    await page.nap(700);
    const n = await page.ev(`new Promise(r=>{const from=searches;let i=0;const t=setInterval(()=>{chat.append(document.createElement('p'));if(++i===200){clearInterval(t);r({n:searches-from,s:i})}},10)})`);
    console.log(`${n.n} searches for ${n.s} changes`);
    assert(n.n >= 2 && n.n <= 12, 'searches: ' + n.n);
    // After a quiet time it is there at once, before the page is drawn; in the middle of the noise soon after.
    const has = `!!document.querySelector('#side li+li')`, at = html => page.ev(`new Promise(r=>{side.innerHTML=${JSON.stringify(html)};setTimeout(()=>r(${has}),0)})`);
    await page.nap(600);
    // The timer of 2 s can have looked just before.
    let quick = false; for (let i = 0; i < 3 && !quick; i++) { await at(''); await page.nap(600); quick = await at(row); } assert(quick);
    await page.ev(`side.innerHTML='';chat.append('x');0`); await page.nap(20); await page.ev(`side.innerHTML=${JSON.stringify(row)};0`); await page.nap(600); assert(await page.ev(has));
    assert.equal(await page.ev(`document.querySelectorAll('#side li').length`), 2);
    // Only ours is taken away, in the middle of the noise: back before the page is drawn, every time.
    const lost = await page.ev(`new Promise(async r=>{let n=0;for(let i=0;i<20;i++){chat.append('x');await 0;document.querySelector('#side li+li')?.remove();await new Promise(f=>setTimeout(f,0));if(!${has})n++;await new Promise(f=>setTimeout(f,30))}r(n)})`);
    assert.equal(lost, 0);
    // Turned off with a search still to come: nothing comes back.
    await page.ev(`side.innerHTML='';0`); await page.nap(20); await page.ev(`side.innerHTML=${JSON.stringify(row)};0`); await page.nap(5); await page.ev(`__ClaudePluginsV2.uninstall();0`); await page.nap(2500);
    assert.equal(await page.ev(`document.querySelectorAll('#side li').length`), 1);
    console.log('row ok'); return 0;
  } catch (e) { console.log(e.stack.slice(0, 600)); return 1; } finally { await page.close(); }
})().then(code => process.exit(code));
