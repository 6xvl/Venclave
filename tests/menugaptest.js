const fs = require('fs'), path = require('path'), assert = require('assert/strict');
const logo = require('../plugins/_core/logos');
const read = f => fs.readFileSync(path.join(__dirname,'../plugins',f+'.js'),'utf8');
const shots = process.argv[2], before = process.argv[3] === 'before';
const models = ['Opus 5.6','Fable 5.2','Haiku 4.5','Opus 5.5','Opus 4.6','Sonnet 4.6','Sonnet 4.5','Opus 4.8','Opus 4.7','Opus 4.5'].map((name,i)=>({name,id:'m'+i,section:i<3?'main':'overflow'}));
const all = models.concat(models.map(m=>({...m,id:'claude-2:'+m.id,venNative:m.id,venLabel:m.name,name:m.name+' · Claude 2',section:'overflow',venProvider:'Claude 2'})),
  ['GPT-6.3 Astra','GPT-6.2 Sol','GPT-6 Sol','GPT-6 Luna','DeepSeek V4 Flash'].map((name,i)=>({name,id:'other'+i,section:'overflow',venRoom:129000,venProvider:i===4?'DeepSeek':'Codex'})));
const providers = ['Anthropic','Codex','DeepSeek','Claude 2','Local'].map(name=>({name,local:name==='Local',logo:logo(name)?.uri}));
const html = `<!doctype html><style>body{background:#232321;color:#faf9f5;font:14px/20px system-ui;--cds-fill-accent:#da7756;--pop:#30302e}body.light{background:#faf9f5;color:#252522;--pop:white;--cds-fill-accent:#bd502b}
[role=menu]{position:absolute;background:var(--pop);padding:4px;border-radius:14px;border:1px solid #8884;box-shadow:0 6px 24px #0002}#main{left:40px;bottom:84px;width:252px}#sub{width:max-content;display:none}
.row{display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:9px}.row[data-highlighted]{background:#8883}.flex-1,b{flex:1;font-weight:450}kbd,i{font:inherit;color:color-mix(in srgb,currentColor 76%,transparent)}i{font-size:20px}[role=separator]{height:1px;margin:4px 8px;background:#8884}button{position:absolute;bottom:40px;left:52px;color:inherit;background:none;border:none;font:inherit}</style>
<div data-session-id=x><button data-cds=ModelSelector aria-expanded=true>Opus 5.6 · Claude 2 ﹀</button></div>
<div id=main role=menu data-cds=ModelSelector data-open><div class=cds-menu-scroller>${models.slice(0,3).map((m,i)=>`<div class=row data-model-id=${m.id} role=menuitemradio><b>${m.name}</b><kbd>${i?i+1:''}</kbd></div>`).join('')}<div role=separator></div><div class=row role=menuitem aria-haspopup=menu><b>Effort</b><kbd>Medium</kbd><i>›</i></div><div class=row role=menuitem aria-haspopup=menu aria-controls=sub onclick="sub.style.display='block';this.setAttribute('aria-expanded','true')"><i>›</i></div></div></div><div><div id=sub role=menu><div class=cds-menu-scroller></div></div></div>`;
(async()=>{
  const page = await require('./edge')(html,{width:740,height:740,offline:true,shots});
  const {ev,nap,shot,over} = page, picture = name=>shots && shot(name,{x:0,y:0,width:720,height:540,scale:2});
  try {
    await page.send("Emulation.setDeviceMetricsOverride",{width:720,height:540,deviceScaleFactor:1,mobile:false});
    await ev(`(()=>{${['_core/icons','_core/motion','Providers/switchline','_core/Claude/Page/messagebox','_core/Claude/Page/modelmenu','Providers/menu'].map(read).join('\n')}
      window.__VenclaveIcons={'claude logo':Promise.resolve(Array.from({length:12},(_,i)=>{const p=(a,r)=>[50+r*Math.cos(a),50+r*Math.sin(a)];return 'M50 50L'+p(i*.524,48)+'L'+p(i*.524+.17,47)+'L'+p(i*.524+.33,17)+'Z'}).join(''))};
      window.times=[];window.picked=[];window.brought=[];new PerformanceObserver(l=>times.push(...l.getEntries().map(e=>e.duration))).observe({type:'longtask'});
      main.onpointerover=e=>main.querySelectorAll('[data-model-id]').forEach(r=>r.toggleAttribute('data-highlighted',r.contains(e.target)));
      window.start=performance.now();modelMenu(${JSON.stringify(providers)}).watch({models:()=>${JSON.stringify(all)},chat:(id,f)=>f({size:320000,answered:{m1:Date.now()}}),pick:(...a)=>picked.push(a),bring:id=>{brought.push(id);return true},rooms:{m0:500000,m1:500000,m2:150000,m3:500000,m4:500000,m5:500000,m6:500000,m7:500000,m8:500000,m9:500000},want(){}});window.ms=performance.now()-start;})()`);
    await nap(350);
    if(before) await picture('before');
    assert.equal(await ev(`main.querySelector('.cds-menu-scroller').offsetHeight-main.querySelector('[aria-haspopup]').offsetTop-main.querySelector('[aria-haspopup]').offsetHeight`),0);
    await picture('after-rest');
    const positions = () => ev(`Array.from(document.querySelectorAll('.row:not(.ven-glide),.ven-chip:not(.ven-glide),#sub'),r=>[r.offsetTop,r.offsetLeft,r.offsetWidth,r.offsetHeight])`);
    const initial = await positions();
    for(let i=0;i<3;i++) { await over('[data-model-id=m'+i+']'); await nap(40); assert.deepEqual(await positions(),initial); assert.equal(await ev(`document.querySelector('.ven-reads').textContent`),i===2?'too big':'reads 320k'); }
    for(const p of ['Anthropic','DeepSeek','Codex','Claude 2']) {
      await over(`[data-provider="${p}"]`); await nap(460);
      const base = await positions();
      assert(await ev(`sub.getBoundingClientRect().left>=main.getBoundingClientRect().right-8`),p+': the panel stands beside the menu, also with six versions');
      for (const label of await ev(`Array.from(sub.querySelectorAll('[aria-label]'),c=>c.ariaLabel)`)) {
        await over(`.ven-chip[aria-label="${label}"]`);await nap(35);assert.deepEqual(await positions(),base);
        assert(await ev(`!document.querySelector('.ven-reads') || document.querySelector('.ven-reads').scrollWidth<=document.querySelector('.ven-reads').clientWidth`));
      }
      if(p==='Codex') await picture('after-codex');
    }
    await over('.ven-chip[aria-label="Opus 5.5"]'); await picture('after-dark');await ev(`document.body.className='light'`);await picture('after-light');
    // Claude's open menu has no row for these, as with more models than it has room for: the app gets the choice itself.
    await ev(`document.querySelector('.ven-chip[aria-label="Opus 5.5"]').click()`);
    assert.deepEqual(await ev('[picked,brought]'),[[['x','claude-2:m3']],[]]);
    // A chat that is not there yet has nobody to tell, so Claude's own row is asked for.
    await ev(`document.querySelector('[data-session-id]').dataset.sessionId='new'`);await nap(40);
    await ev(`document.querySelector('.ven-chip[aria-label="Opus 5.5"]').click()`);
    assert.deepEqual(await ev('[picked.length,brought]'),[1,['claude-2:m3']]);
    await ev(`document.querySelector('[data-session-id]').dataset.sessionId='x'`);await nap(40);
    // Closed in the middle of a warning: Claude's row is as it was.
    await over('[data-model-id=m2]');await nap(40);assert.equal(await ev(`document.querySelector('.ven-reads').textContent`),'too big');
    await ev(`document.querySelector('button').setAttribute('aria-expanded','false')`);await nap(60);
    assert.deepEqual(await ev(`(()=>{const r=main.querySelector('[data-model-id=m2]');return [!!document.querySelector('.ven-reads'),r.hasAttribute('aria-description'),r.querySelector('kbd').className];})()`),[false,false,'']);
    // Two chats side by side: the first one's menu closes before it was there, and the second one's opens. It is the second one's.
    await ev(`(()=>{picked.length=0;main.classList.remove('ven-models');main.querySelectorAll('.ven-list').forEach(e=>e.remove());main.removeAttribute('data-open');
      const a=document.querySelector('button'),pane=a.closest('[data-session-id]').cloneNode(true);pane.dataset.sessionId='second';document.body.append(pane);const b=pane.querySelector('button');
      a.setAttribute('aria-expanded','true');requestAnimationFrame(()=>requestAnimationFrame(()=>{a.setAttribute('aria-expanded','false');b.setAttribute('aria-expanded','true');queueMicrotask(()=>main.setAttribute('data-open',''));}));})()`);
    await nap(300);await ev(`document.querySelector('[data-provider="Claude 2"]').click()`);await nap(460);await ev(`document.querySelector('.ven-chip[aria-label="Opus 5.5"]').click()`);
    assert.deepEqual(await ev('picked'),[['second','claude-2:m3']]);
    console.log(await ev('({ms,times})'));
  } finally { await page.close(); }
})();
