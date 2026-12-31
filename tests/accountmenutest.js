const fs = require('fs'), path = require('path'), assert = require('assert/strict');
const read = file => fs.readFileSync(path.join(__dirname, '../plugins', file + '.js'), 'utf8');
const shots = process.argv[2];
if (shots) fs.mkdirSync(shots, {recursive:true});
const html = `<!doctype html><style>body{background:#202020;color:#eee;font:15px Segoe UI;--cds-fill-accent:#ef9978}
[role=menu],button{background:#303030;border:1px solid #444;border-radius:14px;position:absolute;padding:8px;box-shadow:0 6px 24px #0003}
button{color:inherit;font:inherit;left:54px;top:330px;padding:8px 16px}#main{left:54px;bottom:130px;width:215px}#sub{left:0;top:0;width:max-content}
.row{display:flex;padding:9px 10px}.flex-1{flex:1}.row[data-highlighted]{background:#ffffff12;border-radius:8px}</style>
<button data-cds=ModelSelector aria-expanded=true></button><div id=main role=menu data-cds=ModelSelector data-open><div class=cds-menu-scroller><div class=row>Opus 5.6</div><div class=row>Fable 5.2</div><div class=row role=menuitem aria-haspopup=menu aria-controls=sub onclick="this.setAttribute('aria-expanded','true')"><span>›</span></div></div></div><div><div id=sub role=menu><div class=cds-menu-scroller></div></div></div>`;
(async () => {
  const page = await require('./edge')(html,{width:640,height:510,offline:true,shots});
  const {ev,nap,shot} = page;
  try {
    const button = await ev(`(()=>{${read('_core/icons')}\n${read('_core/motion')}\n${read('_core/Claude/Page/messagebox')}\n${read('_core/Claude/Page/modelmenu')}\n${read('Providers/menu')}\n${read('Providers/page').split('if (window.__VenclaveProviders)')[0]}
      window.TOP=[]; window.native=['opus-5-6','fable-5-2','opus-4-6','haiku-4-5-20251001','old'].map((v,i)=>({id:'claude-'+v,name:['Opus 5.6','Fable 5.2','Opus 4.6',null,'Old'][i]||'claude-'+v,section:i===4?'deprecated':i<2?'main':'overflow'}));
      window.MODELS=native.map(m=>({id:'claude-2:'+m.id,native:m.id,name:m.id,provider:'Claude 2',own:true})).reverse();
      window.arranged=arranged; list=arranged(native); var b=document.querySelector('button'); b.textContent=list.find(m=>m.id===MODELS.at(-1).id).short_name;
      modelMenu([{name:'Anthropic'},{name:'Claude 2'}]).watch({models:()=>list});return b.textContent;})()`);
    assert.equal(button,'Opus 5.6 · Claude 2');
    await ev(`document.querySelector('[data-provider="Claude 2"]').click()`); await nap(450);
    assert.equal(await ev(`document.querySelector('.ven-title>span:nth-child(2)').textContent`),'Claude 2');
    assert.deepEqual(await ev(`Array.from(document.querySelectorAll('.ven-chip:not(.ven-glide)'),e=>e.ariaLabel)`),['Opus 5.6','Opus 4.6','Fable 5.2','Haiku 4.5']);
    assert.equal(await ev(`document.querySelector('.ven-chip[aria-checked=true]').venModel.id`),'claude-2:claude-opus-5-6');
    await shot('open'); await ev(`document.querySelectorAll('[role=menu]').forEach(e=>e.remove())`); await shot('closed',{x:24,y:304,width:330,height:88,scale:1});
    // Claude turns a model off, or no longer lists it, while a chat on the other account uses it: it keeps its name but can't be picked anew.
    const after = await ev(`(()=>{const id='claude-2:claude-opus-5-6', of=l=>{const m=l.find(m=>m.id===id);return m?[m.name,m.section]:null;};
      return [of(arranged(native.map(m=>m.id==='claude-opus-5-6'?{...m,disabled:true}:m))),of(arranged(native.filter(m=>m.id!=='claude-opus-5-6')))];})()`);
    assert.deepEqual(after,[['Opus 5.6 · Claude 2','deprecated'],['Opus 5.6 · Claude 2','deprecated']]);
    console.log('account menu ok');
  } finally { await page.close(); }
})();
