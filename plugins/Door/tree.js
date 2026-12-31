// Snapshot only structural names and function identities; never serialize a fiber or its props.
async function collect(allowedClasses=[], allowedAttributes=[]) {
  const functions=[], ids=new Map(), components={}, elements=[], pending=[];
  const id=f=>{if(typeof f!=='function')return null;if(!ids.has(f)){ids.set(f,functions.length);functions.push(f);}return ids.get(f);};
  const handlers=p=>Object.keys(p||{}).filter(k=>/^on[A-Z][A-Za-z]*$/.test(k)).slice(0,32).flatMap(k=>{const f=Object.getOwnPropertyDescriptor(p,k)?.value;return typeof f==='function'?[[k,id(f)]]:[];});
  const pause=()=>new Promise(r=>setTimeout(r,0));
  let deadline=performance.now()+12;
  const tick=async()=>{await pause();deadline=performance.now()+12;};
  const classes=new Set(allowedClasses), attributes=new Set(allowedAttributes);
  const html=new Set('a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label legend li link main map mark menu meta meter nav noscript object ol optgroup option output p picture pre progress q rp rt ruby s samp script search section select slot small source span strong style sub summary sup table tbody td template textarea tfoot th thead time title tr track u ul var video wbr'.split(' '));
  const svg=new Set('svg a animate animateMotion animateTransform circle clipPath defs desc ellipse feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence filter foreignObject g image line linearGradient marker mask metadata mpath path pattern polygon polyline radialGradient rect script set stop style switch symbol text textPath title tspan use view'.split(' '));
  const roots=new Set();
  const walker=document.createTreeWalker(document,NodeFilter.SHOW_ELEMENT);
  for(let e=walker.nextNode();e;e=walker.nextNode()) {
    for(const k of Object.getOwnPropertyNames(e))if(k.startsWith('__reactContainer$')){
      const f=e[k], root=f?.stateNode?.current||f;
      if(root&&!roots.has(root)){roots.add(root);pending.push([root,[]]);}
    }
    if(performance.now()>deadline)await tick();
  }
  const seen=new Set();
  while(pending.length){
    const [f,chain]=pending.pop();if(seen.has(f))continue;seen.add(f);
    const component=id(typeof f.type==='function'?f.type:f.type?.render);
    const props=handlers(f.memoizedProps);
    let next=chain;
    if(component!==null){components[component]=(components[component]||0)+1;next=[[component,props],...chain].slice(0,6);}
    const e=f.stateNode;
    if(typeof f.type==='string'&&e?.nodeType===1){
      const tags=e.namespaceURI==='http://www.w3.org/2000/svg'?svg:html;
      if(tags.has(e.localName)){
        const name=e.localName+Array.from(e.classList).filter(x=>classes.has(x)).slice(0,12).map(x=>'.'+x).join('')+e.getAttributeNames().filter(x=>attributes.has(x)).slice(0,12).map(x=>'['+x+']').join('');
        elements.push({name,components:chain,handlers:props});
      }
    }
    if(f.sibling)pending.push([f.sibling,chain]);if(f.child)pending.push([f.child,next]);
    if(performance.now()>deadline)await tick();
  }
  return {functions,components,elements};
}

// Scan original stylesheet text on the inspector side. Quoted strings, escapes,
// comments and bracket/function contents cannot end a selector prelude.
const { OURS } = require('./code');
function names(text,classes,attributes){
  const decode=x=>x.replace(/\\([\da-f]{1,6})(?:\r\n|\s)?|\\(.)/gi,(_,hex,c)=>hex?String.fromCodePoint(Math.min(0x10ffff,parseInt(hex,16))):c);
  const tokens=/\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\\(?:[\da-f]{1,6}\s?|[\s\S])|[\[\]();{}]/gi;
  const selector=/\[\s*((?:\\[\da-f]{1,6}\s?|\\.|[\w\u0080-\uffff-])+)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\\.|[^\]"'\\])*\]|\.((?:\\[\da-f]{1,6}\s?|\\.|[\w\u0080-\uffff-])+)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\\./gi;
  let start=0, depth=0;const blocks=[];
  for(const m of text.matchAll(tokens)){
    const t=m[0];
    if(t==='['||t==='(')depth++;
    if(t===']'||t===')')depth--;
    if(depth)continue;
    if(t==='{'){
      const prelude=text.slice(start,m.index).replace(/\/\*[\s\S]*?\*\//g,' ').trim();
      const rule=!prelude.startsWith('@')&&!blocks.at(-1);
      if(rule)for(const hit of prelude.matchAll(selector)){
        if(hit[2])classes.add(decode(hit[2]));
        if(hit[1]){const a=decode(hit[1]);if(/^(?:data|aria)-/.test(a))attributes.add(a);}
      }
      // Skip declarations (including curly blocks in custom-property values).
      blocks.push(rule||!!blocks.at(-1)||/^@(?:font-face|property|page|counter-style|(?:-\w+-)?keyframes)\b/i.test(prelude));
    }else if(t==='}')blocks.pop();
    if(t==='{'||t==='}'||t===';')start=m.index+1;
  }
}

const snapshots=new Map();
function drop(token){const entry=snapshots.get(token);if(entry){clearTimeout(entry.timer);snapshots.delete(token);}}

function page(snapshot,from){
  let end=from,size=64;
  const components=from===0?snapshot.components:[];
  size+=Buffer.byteLength(JSON.stringify(components));
  while(end<snapshot.elements.length){
    const n=Buffer.byteLength(JSON.stringify(snapshot.elements[end]))+1;
    if(size+n>2800000)break;
    size+=n;end++;
  }
  if(end===from&&end<snapshot.elements.length)throw new Error('tree row exceeds answer limit');
  return {components,elements:snapshot.elements.slice(from,end),next:end<snapshot.elements.length?end:null};
}
async function tree(send,hear,from,token,signal){
  const check=()=>{if(signal?.aborted){drop(token);throw new Error('tree cancelled');}};
  check();
  if(!from)drop(token);
  if(from){const snapshot=snapshots.get(token);if(!snapshot)throw new Error('tree snapshot expired');const result=page(snapshot.data,from);if(result.next===null)drop(token);return result;}

  const files=new Map(), sheets=new Map(), group='door-tree';
  hear((method,p)=>{
    if(method==='Debugger.scriptParsed'&&!p.hasSourceURL&&OURS.test(p.url))files.set(p.scriptId,p.url.split('/').pop());
    if(method==='CSS.styleSheetAdded'){
      const h=p.header;
      if(h.isInline===false&&h.isMutable===false&&h.isConstructed===false&&OURS.test(h.sourceURL)&&h.sourceURL.endsWith('.css'))sheets.set(h.styleSheetId,h.sourceURL);
    }
    if(method==='CSS.styleSheetRemoved'||method==='CSS.styleSheetChanged')sheets.delete(p.styleSheetId);
  });
  try {
    await send('Debugger.setSkipAllPauses',{skip:true}).catch(()=>{});
    await send('Debugger.enable');await send('Debugger.setSkipAllPauses',{skip:true});
    const classes=new Set(), attributes=new Set();
    try {
      const linked=await send('Runtime.evaluate',{expression:`Array.from(document.querySelectorAll('link[rel~="stylesheet" i][href]'), e=>e.href).filter(u=>(${OURS}).test(u))`,returnByValue:true});
      const urls=new Set(linked.result?.value||[]);
      await send('DOM.enable');await send('CSS.enable');
      for(const [styleSheetId,url] of sheets){
        check();
        if(!urls.has(url))continue;
        const source=await send('CSS.getStyleSheetText',{styleSheetId}).catch(()=>null);
        if(sheets.has(styleSheetId)&&typeof source?.text==='string')names(source.text,classes,attributes);
      }
    }catch{classes.clear();attributes.clear();}
    check();
    const got=await send('Runtime.evaluate',{expression:`(${collect})(${JSON.stringify([...classes])},${JSON.stringify([...attributes])})`,awaitPromise:true,objectGroup:group});
    if(got.exceptionDetails||!got.result?.objectId)throw new Error('could not read the React tree');
    const at=[];
    const read=async(functionDeclaration,args=[],returnByValue=true)=>(await send('Runtime.callFunctionOn',{objectId:got.result.objectId,functionDeclaration,arguments:args.map(value=>({value})),returnByValue,awaitPromise:true,objectGroup:group})).result;
    const piece={rows:[],components:{}};
    let offset=0;
    do {
      const chunk=(await read('async function(from){const rows=[];let size=0;while(from<this.elements.length&&size<240000){const stop=performance.now()+12;do {const r=this.elements[from++];rows.push(r);size+=JSON.stringify(r).length;}while(from<this.elements.length&&size<240000&&performance.now()<stop);if(from<this.elements.length&&size<240000)await new Promise(r=>setTimeout(r,0));}return {rows,components:this.components,next:from<this.elements.length?from:null}}',[offset])).value;
      piece.rows.push(...chunk.rows);piece.components=chunk.components;offset=chunk.next;
      check();
    }while(offset!==null);
    const wanted=new Set(Object.keys(piece.components).map(Number));
    for(const row of piece.rows){for(const [i,hs] of row.components){wanted.add(i);for(const [,j] of hs)wanted.add(j);}for(const [,j] of row.handlers)wanted.add(j);}
    const refs=await read('function(ids){return ids.map(i=>this.functions[i])}',[[...wanted]],false);
    const props=(await send('Runtime.getProperties',{objectId:refs.objectId,ownProperties:true})).result.filter(p=>/^\d+$/.test(p.name));
    const keys=[...wanted];
    for(let i=0;i<props.length;i+=24){check();await Promise.all(props.slice(i,i+24).map(async p=>{
      const inside=(await send('Runtime.getProperties',{objectId:p.value.objectId,ownProperties:true})).internalProperties||[];
      const l=inside.find(x=>x.name==='[[FunctionLocation]]')?.value?.value, file=l&&files.get(l.scriptId);
      at[keys[Number(p.name)]]=file&&/^[\w.@~-]+\.m?js$/.test(file)?`${file}:${l.lineNumber+1}:${l.columnNumber}`:null;
    }));}
    check();
    const hs=list=>list.filter(([,i])=>at[i]).map(([k,i])=>[k,at[i]]);
    const snapshot={components:Object.entries(piece.components).filter(([i])=>at[i]).map(([i,count])=>[at[i],count]),elements:piece.rows.map(r=>({name:r.name,components:r.components.filter(([i])=>at[i]).map(([i,h])=>[at[i],hs(h)]),handlers:hs(r.handlers)}))};
    const first=page(snapshot,0);
    if(first.next!==null&&typeof token==='string'&&/^[a-f0-9-]{36}$/.test(token)){
      if(snapshots.size>=4)drop(snapshots.keys().next().value);
      const timer=setTimeout(()=>drop(token),45000);timer.unref();snapshots.set(token,{data:snapshot,timer});
    }
    return first;
  } finally {await send('Runtime.releaseObjectGroup',{objectGroup:group}).catch(()=>{});}
}
module.exports={tree,collect};
