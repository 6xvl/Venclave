const assert=require('node:assert/strict');
const edge=require('./edge');
const {tree}=require('../plugins/Door/tree');
(async()=>{
  const html=`<link rel="stylesheet" href="https://assets-proxy.anthropic.com/claude-ai/fixture.css"><link rel="stylesheet" href="https://foreign.invalid/foreign.css"><style>.private-title[data-private-title]{color:red}</style><main id="private-id"><button class="title chat-123 123 private-title 550e8400-e29b-41d4-a716-446655440000" data-chat-123 data-private-title data-550e8400-e29b-41d4-a716-446655440000 data-mark="private-value">private text</button></main><script>
  function App(){} function click(){};const root=document.querySelector('main'),button=root.firstElementChild;
  const node={type:'button',stateNode:button,memoizedProps:{onClick:click,children:'private prop'}};
  const fiber={child:{type:App,memoizedProps:{onOpen:click},child:node}};
  node.sibling={type:"private-title",stateNode:document.createElement("private-title")};
  root.__reactContainer$mock={stateNode:{current:fiber}};
  </script>`;
  const page=await edge(html,{offline:true});
  try {
    // edge exposes CDP responses but not event listeners; the fixture's only script is its local file.
    await page.ev(`(()=>{const s=new CSSStyleSheet();s.replaceSync('.chat-123[data-chat-123]{}');document.adoptedStyleSheets=[s];document.querySelector('style').sheet.insertRule('.chat-123[data-chat-123]{}');return true;})()`);
    const reads=[];
    const send=async(method,args)=>{
      if(method==='CSS.getStyleSheetText'){reads.push(args.styleSheetId);return {text:args.styleSheetId==='linked'?'.title[data-mark]{color:red}':'.private-title[data-private-title]{}'};}
      const r=await page.send(method,args);
      if(r.error)throw Error(r.error.message);
      return r.result;
    };
    const hear=fn=>{for(let i=1;i<32;i++)fn('Debugger.scriptParsed',{scriptId:String(i),url:'https://assets-proxy.anthropic.com/claude-ai/fixture.js'});};
    const styles=fn=>{
      hear(fn);
      for(const [styleSheetId,sourceURL,flags] of [
        ['linked','https://assets-proxy.anthropic.com/claude-ai/fixture.css',{}],
        ['inserted','https://assets-proxy.anthropic.com/claude-ai/fixture.css',{isMutable:true}],
        ['inline','https://assets-proxy.anthropic.com/claude-ai/fixture.css',{isInline:true}],
        ['constructed','https://assets-proxy.anthropic.com/claude-ai/fixture.css',{isConstructed:true}],
        ['foreign','https://foreign.invalid/foreign.css',{}],
        ['unlinked','https://assets-proxy.anthropic.com/claude-ai/unlinked.css',{}],
      ])fn('CSS.styleSheetAdded',{header:{styleSheetId,sourceURL,isInline:false,isMutable:false,isConstructed:false,...flags}});
    };
    const answer=await tree(send,styles,0);
    assert.deepEqual(reads,['linked']);
    assert.equal(answer.elements[0].name,'button.title[data-mark]');
    assert.match(answer.elements[0].handlers[0][1],/^fixture.js:[0-9]+:[0-9]+$/);
    assert(!JSON.stringify(answer).includes('private'));
    const evidence=await page.ev(`(async()=>{const r=await (${require('../plugins/Door/tree').collect})();return {n:r.functions.length,handlers:r.elements[0].handlers,chain:r.elements[0].components}})()`);
    assert.equal(evidence.n,2);assert.deepEqual(evidence.handlers,[['onClick',1]]);assert.deepEqual(evidence.chain,[[0,[['onOpen',1]]]]);
    assert.equal(answer.elements.length,1);
    await page.ev(`(()=>{let head=node;for(let i=1;i<26000;i++){const el=button.cloneNode(false);head=head.sibling={type:'button',stateNode:el,memoizedProps:{onClick:click}};}return 1;})()`);
    const worst=await page.ev(`(async()=>{let worst=0,last=performance.now();const t=setInterval(()=>{const n=performance.now();worst=Math.max(worst,n-last-5);last=n;},5);const r=await (${require('../plugins/Door/tree').collect})();await new Promise(r=>setTimeout(r,15));clearInterval(t);return [r.elements.length,worst];})()`);
    console.log('26,000 elements; longest stop '+worst[1].toFixed(1)+' ms');
    assert.equal(worst[0],26000);assert(worst[1]<50);
    const token=require('crypto').randomUUID();
    const first=await tree(send,styles,0,token);assert(first.next);assert(Buffer.byteLength(JSON.stringify(first))<3000000);
    const cancel=new AbortController();cancel.abort();
    await assert.rejects(tree(send,hear,first.next,token,cancel.signal),/cancelled/);
    await assert.rejects(tree(send,hear,first.next,token),/expired/);
    let next=0,count=0;
    do{const piece=await tree(send,styles,next,token);assert(Buffer.byteLength(JSON.stringify(piece))<3000000);count+=piece.elements.length;next=piece.next;}while(next!==null);
    assert.equal(count,26000);await assert.rejects(tree(send,hear,first.next,token),/expired/);
    console.log('Door tree Edge fixture passed');
  } finally {await page.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
