const fs=require('fs'),path=require('path'),{spawn}=require('child_process');
// The settings form with a real mouse and keyboard, in Edge without a window. node formtest.js
const P=path.join(__dirname,'../plugins/PluginsV2/'), R=fs.mkdtempSync(path.join(require('os').tmpdir(),'venclave-form-'));
const ui='(function(){'+['../_core/Claude/Page/sidebar.js', '../_core/Claude/Page/messagebox.js', 'mark.js','themes.js','providers.js','ui.js'].map(f=>fs.readFileSync(P+f,'utf8')).join('\n')+'\n})();';
const list=[{name:'Alpha',enabled:true,started:true,settings:[{key:'t',type:'text',label:'Text',value:'',default:''},{key:'u',type:'text',label:'Other',value:'',default:''},{key:'longText',type:'text',label:'Long',value:Array.from({length:60},(_,i)=>'line '+i).join('\n'),default:''}]},{name:'Beta',enabled:false,settings:[]}];
fs.writeFileSync(R+'/form.html','<!doctype html><meta charset=utf8><body><script>'+ui+'</script><script>window.L='+JSON.stringify(list)+';window.sent=[];window.drain=()=>{let c;while(c=__ClaudePluginsV2.poll())sent.push(c)};__ClaudePluginsV2.open();__ClaudePluginsV2.render({plugins:L});</script>');
const edge=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless=new','--disable-gpu','--remote-debugging-port=9377','--window-size=1000,800','--user-data-dir='+path.join(R,'edge3'),'file:///'+R.replace(/\\/g,'/')+'/form.html']);
const nap=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  let t; for(let i=0;i<50&&!t;i++){await nap(200);try{t=(await(await fetch('http://127.0.0.1:9377/json/list')).json()).find(x=>x.url.includes('form.html'))}catch(e){}}
  const ws=new WebSocket(t.webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r);
  let id=0;const w=new Map();ws.onmessage=m=>{const d=JSON.parse(m.data);if(w.has(d.id)){w.get(d.id)(d.result);w.delete(d.id)}};
  const send=(method,params)=>new Promise(r=>{w.set(++id,r);ws.send(JSON.stringify({id,method,params}))});
  const ev=async e=>(await send('Runtime.evaluate',{expression:e,returnByValue:true})).result.value;
  const at=sel=>ev(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  const click=async sel=>{const p=await at(sel);for(const type of['mousePressed','mouseReleased']){await send('Input.dispatchMouseEvent',{type,x:p.x,y:p.y,button:'left',clickCount:1});await nap(60)}};
  const key=async(k,code)=>{await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:k,code:k,windowsVirtualKeyCode:code});await send('Input.dispatchKeyEvent',{type:'keyUp',key:k,code:k,windowsVirtualKeyCode:code});await nap(80)};
  const fresh=async()=>{await send('Page.reload',{});await nap(800);await click('[data-plugin=Alpha] [data-control=gear]');await ev('drain(),sent.length=0')};
  const T='[data-plugin=Alpha] [data-control="set t"]';
  await fresh();await click(T);await send('Input.insertText',{text:'hello'});await click('[data-plugin=Beta] [data-control=switch]');
  console.log('type, then click Beta\'s switch: sent',await ev('drain(),JSON.stringify(sent.map(c=>c.type+" "+c.name))'));
  await fresh();await click(T);await send('Input.insertText',{text:'hello'});await key('Tab',9);await send('Input.insertText',{text:'next'});await ev('__ClaudePluginsV2.render({plugins:L,answered:"Alpha"})');await nap(80);console.log('typed on into',await ev('document.activeElement.value'));
  console.log('type, then Tab: focus on',await ev('document.activeElement.tagName+" "+(document.activeElement.dataset.control||"")'),'sent',await ev('drain(),sent.length'));
  await fresh();await click(T);await send('Input.insertText',{text:'hello'});await ev('__ClaudePluginsV2.render({plugins:L,answered:"Beta"})');await nap(100);await click('h2');
  console.log('type, another answer arrives, click away: field shows',JSON.stringify(await ev(`document.querySelector(${JSON.stringify(T)}).value`)),'sent',await ev('drain(),JSON.stringify(sent.map(c=>c.type+" "+c.value))'));
  // A long text box: Enter makes a line, an answer meanwhile leaves the cursor and the scroll alone, and it is saved once when left.
  const B='[data-plugin=Alpha] [data-control="set longText"]', box=x=>ev(`(()=>{const b=document.querySelector(${JSON.stringify(B)});${x}})()`), same=require('assert/strict').equal;
  await fresh();await ev(`document.querySelector(${JSON.stringify(B)}).scrollIntoView({block:'center'})`);await click(B);await box('b.setSelectionRange(200,200);b.scrollTop=300');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});await send('Input.insertText',{text:'A'});
  const was=await box('return b.scrollTop');await ev('__ClaudePluginsV2.render({plugins:L,answered:"Beta"})');await nap(80);
  same(await box('return document.activeElement===b&&b.selectionStart'),202);same(await box('return b.scrollTop'),was);
  await send('Input.insertText',{text:'B'});same(await box('return b.value.slice(199,205)'),(await ev('L[0].settings[2].value')).slice(199,200)+'\nAB'+(await ev('L[0].settings[2].value')).slice(200,202));
  await ev('drain(),sent.length=0');await click('[data-plugin=Beta] [data-control=switch]');await nap(150);
  same(await ev('drain(),JSON.stringify(sent.map(c=>c.type+" "+c.name))'),'["setting Alpha","set Beta"]');console.log('long text box: cursor, scroll, Enter and leaving it work');
  edge.kill();process.exit(0);
})().catch(e=>{console.log(e.message);edge.kill();process.exit(1)});
