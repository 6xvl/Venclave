const { definePlugin } = require('../_api');
const { serve } = require('./media');

let active = null;

module.exports = definePlugin({
  name: 'PagePatches',
  description: 'Page-side Claude patches: inline video, image-gen frames and Library sidebar.',
  defaultEnabled: true,
  async start(ctx) {
    const electron = ctx.electron;
    if (active) active.close();   // of a start that failed further down
    active = serve(require('path').join(require('os').homedir(), '.claude'), ctx.log);
// Main process. Inline video in the transcript, added to the page on every load.
//   Pictures and videos of chats come from media.js.
//   Video: markdown `![](data:video/...)` renders as a dead <img> (CSP forbids data: video, and <img> can't play
//   it anyway). A persistent observer swaps that <img> for a Media Chrome player (bundled in assets/, skinned to
//   look like Plyr) fed a blob URL. No minified anchors -> survives app updates.
if (globalThis.__pagePatch) return 'already armed on wc ' + globalThis.__pagePatch;
const fs = require('fs');
const MEDIA_CHROME = fs.readFileSync(ctx.pluginDir + '\\assets\\media-chrome.iife.js', 'utf8');
const wc = electron.webContents.getAllWebContents().find(w => w.getURL().startsWith('https://claude.ai/'));
if (!wc) return 'ERR no claude.ai page';

// --- video: Media Chrome player (Plyr-skinned) swapped in for any data:video <img>. MEDIA_CHROME (the iife, which
// defines the <media-*> elements) is prepended to this script at inject time, so the elements exist before swap runs. ---
const VIDEO_OBSERVER = `(function(){
  var MEDIA_URL="http://127.0.0.1:8113/media/";          // media.js gives the real bytes; the chat only carries this URL
  function human(bytes){ var k=1024,u=["B","KB","MB","GB"],i=bytes?Math.floor(Math.log(bytes)/Math.log(k)):0; return (bytes/Math.pow(k,i)).toFixed(i?1:0)+" "+u[i]; }
  var SKIN="media-controller.plyr-skin{display:block;width:100%;background:#000;border-radius:10px;overflow:hidden;--media-primary-color:#fff;--media-icon-color:#fff;--media-control-background:transparent;--media-control-hover-background:transparent;--media-range-track-height:5px;--media-range-track-border-radius:3px;--media-range-track-background:rgba(255,255,255,.25);--media-range-bar-color:#00b2ff;--media-time-range-buffered-color:rgba(255,255,255,.4);--media-range-thumb-background:#fff;--media-range-thumb-width:13px;--media-range-thumb-height:13px;--media-font-size:13px;--media-button-icon-width:18px}"
    +"media-controller.plyr-skin video[slot=media]{display:block;width:100%;max-height:70vh;background:#000}"
    +".plyr-skin media-control-bar{background:linear-gradient(transparent,rgba(0,0,0,.75));padding:8px 10px 6px}"
    +".plyr-skin media-time-range{flex:1;margin:0 6px}"
    +".plyr-skin .vol{position:relative;display:inline-flex;align-items:center}"
    +".plyr-skin .vol media-volume-range{position:absolute;bottom:100%;left:50%;transform:translateX(-50%);width:96px;margin-bottom:8px;padding:6px 8px;background:rgba(20,20,22,.94);border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,.45);opacity:0;pointer-events:none;transition:opacity .12s}"
    +".plyr-skin .vol:hover media-volume-range{opacity:1;pointer-events:auto}"
    +".plyr-skin media-control-bar media-play-button:hover,.plyr-skin media-control-bar media-mute-button:hover,.plyr-skin media-control-bar media-fullscreen-button:hover{--media-primary-color:#00b2ff;--media-icon-color:#00b2ff}"
    +".plyr-skin .center-play{--media-control-background:rgba(0,178,255,.9);--media-control-hover-background:#00b2ff;--media-button-icon-width:26px;width:64px;height:64px;border-radius:50%;transition:opacity .2s,transform .2s}"
    +".plyr-skin .center-play:hover{transform:scale(1.06)}"
    +".plyr-skin:not([mediapaused]) .center-play{opacity:0;pointer-events:none}"
    +'a[href*="/media/"][href*="slot="]{display:none!important}';   // image-gen frame links never flash before the observer swaps them
  function injectSkin(){ if(document.getElementById("plyr-skin-css")||!document.head)return; var st=document.createElement("style"); st.id="plyr-skin-css"; st.textContent=SKIN; document.head.appendChild(st); }
  function urlOf(el){ return el.tagName==="A" ? (el.getAttribute("href")||"") : (el.currentSrc||el.getAttribute("src")||""); }
  function swap(el){
    if(!el||el.dataset.vidswapped)return;
    var s=urlOf(el);
    if(s.indexOf(MEDIA_URL)!==0)return;
    el.dataset.vidswapped="1";
    if(s.indexOf("slot=")>=0){ imgGenFrame(el,s); return; }   // a streamed image-generation frame
    var name=(el.tagName==="A"?el.textContent:el.getAttribute("alt"))||"media";
    var isVid=/\.(mp4|webm|mov|mkv)$/i.test(name);
    fetch(s).then(function(r){return r.blob()}).then(function(blob){   // blob: is allowed by media-src; never touches page CSP
      var url=URL.createObjectURL(blob);
      if(isVid){ buildVideo(el,url,name,blob.size); }
      else { var im=new Image(); im.src=url; im.alt=name; im.style.cssText="max-width:min(640px,100%);height:auto;border-radius:10px;display:block;margin:8px 0"; el.replaceWith(im); }
    }).catch(function(){ el.dataset.vidswapped=""; });
  }
  // Claude-styled dot-matrix reveal: image forms from a field of coral dots lighting up with a % counter,
  // then cross-fades to the crisp image in a rounded card with a download button.
  var CORAL="217,119,87";
  function imgGenFrame(el,url){
    var q={}; (url.split("?")[1]||"").split("&").forEach(function(kv){var a=kv.split("=");q[a[0]]=decodeURIComponent(a[1]||"");});
    var id="imggen-"+(q.slot||"g0"), progress=+q.progress||0, final=q.final==="1";
    var cont=document.getElementById(id);
    if(!cont){ cont=buildDotStage(id); el.replaceWith(cont); animStage(cont); }   // start the dots at once, don't wait on the probe
    else { el.remove(); }
    cont._target = final ? 100 : Math.max(cont._target||0, progress);
    if(final){ cont._finalUrl = url; setTimeout(function(){ revealFinal(cont); }, 1600); }  // guaranteed reveal even if rAF is throttled (window hidden)
    if(!cont._aspectSet){                     // first frame decides the stage aspect, so any ratio fits
      cont._aspectSet=true;
      var probe=new Image();
      probe.onload=function(){ sizeStage(cont, probe.naturalWidth||1, probe.naturalHeight||1); };
      probe.src=url;
    }
  }
  function sizeStage(cont, w, h){
    var W=384, H=Math.max(1, Math.round(W*h/w));
    cont.style.aspectRatio=w+"/"+h;
    var cv=cont._cv; cv.width=W; cv.height=H;
    var GAP=10, cols=Math.ceil(W/GAP), rows=Math.ceil(H/GAP), d=[];
    for(var i=0;i<cols*rows;i++) d.push(Math.random());
    cont._dither=d; cont._cols=cols; cont._rows=rows; cont._gap=GAP;
  }
  function buildDotStage(id){
    var cont=document.createElement("div"); cont.id=id;
    cont.style.cssText="position:relative;margin:10px 0;width:min(384px,100%);aspect-ratio:1/1;border-radius:16px;overflow:hidden;background:#0d0d0d;border:1px solid rgba("+CORAL+",.18)";
    var cv=document.createElement("canvas"); cv.width=384; cv.height=384;
    cv.style.cssText="display:block;width:100%;height:100%;transition:opacity .7s ease";
    var pill=document.createElement("div");
    pill.style.cssText="position:absolute;right:10px;bottom:10px;padding:3px 11px;border-radius:999px;background:rgba(18,18,20,.82);color:rgb("+CORAL+");font:600 12px ui-sans-serif,system-ui,sans-serif;transition:opacity .4s";
    pill.textContent="0%";
    cont.appendChild(cv); cont.appendChild(pill);
    var GAP=10, cols=Math.ceil(384/GAP), rows=Math.ceil(384/GAP), d=[];
    for(var i=0;i<cols*rows;i++) d.push(Math.random());
    cont._cv=cv; cont._pill=pill; cont._shown=0; cont._target=0; cont._dither=d; cont._cols=cols; cont._rows=rows; cont._gap=GAP;
    return cont;
  }
  function animStage(cont){
    function tick(){
      cont._shown += (cont._target - cont._shown)*0.07 + 0.04;   // ease toward target + gentle creep
      if(cont._shown > cont._target) cont._shown = cont._target;
      drawDots(cont, cont._shown/100);
      cont._pill.textContent = Math.round(cont._shown)+"%";
      if(cont._finalUrl && cont._shown >= 99.5){ revealFinal(cont); return; }
      cont._raf = requestAnimationFrame(tick);
    }
    cont._raf = requestAnimationFrame(tick);
  }
  function drawDots(cont, t){
    var cv=cont._cv, g=cv.getContext("2d"), GAP=cont._gap, d=cont._dither, c=cont._cols, r=cont._rows, i=0;
    g.clearRect(0,0,cv.width,cv.height);
    for(var y=0;y<r;y++) for(var x=0;x<c;x++,i++){
      var lit=(t*1.15)-d[i]*0.9;
      var a= lit<=0 ? 0.1 : Math.min(1, 0.32+lit*1.6);   // faint grid even at 0%, bright where lit
      g.beginPath(); g.fillStyle="rgba("+CORAL+","+a+")";
      g.arc(x*GAP+GAP/2, y*GAP+GAP/2, 1.5+a*1.7, 0, 6.2832); g.fill();
    }
  }
  function revealFinal(cont){
    if(cont._revealed) return; cont._revealed=true;              // idempotent: rAF and the setTimeout fallback both call it
    if(cont._raf){ cancelAnimationFrame(cont._raf); cont._raf=0; }
    var img=new Image(); img.dataset.vidswapped="1";
    img.style.cssText="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .7s ease";
    img.onload=function(){
      cont.appendChild(img);
      var dl=document.createElement("a"); dl.href=cont._finalUrl; dl.download="image.png"; dl.title="Download";
      dl.dataset.vidswapped="1";   // its href matches the frame pattern; keep the observer from eating it
      dl.style.cssText="position:absolute;right:10px;bottom:10px;width:32px;height:32px;display:flex;align-items:center;justify-content:center;border-radius:50%;background:rgba(18,18,20,.72);color:#fff;opacity:0;transition:opacity .3s;cursor:pointer";
      dl.innerHTML='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14"/></svg>';
      cont.appendChild(dl);
      var edit=document.createElement("button"); edit.textContent="Edit"; edit.title="Describe a change in the chat";
      edit.style.cssText="position:absolute;left:10px;bottom:10px;padding:6px 14px;border:none;border-radius:999px;background:rgba(18,18,20,.72);color:#fff;font:600 13px ui-sans-serif,system-ui,sans-serif;opacity:0;transition:opacity .25s;cursor:pointer";
      edit.onclick=function(e){ e.preventDefault(); var pm=document.querySelector('[contenteditable=true]'); if(pm){ pm.focus(); try{ document.execCommand("insertText",false,"Edit this image: "); }catch(_){} } };
      cont.appendChild(edit);
      cont.addEventListener("mouseenter",function(){dl.style.opacity="1";edit.style.opacity="1"});
      cont.addEventListener("mouseleave",function(){dl.style.opacity="0";edit.style.opacity="0"});
      void img.offsetWidth;   // reflow so the 0->1 transition applies without rAF (rAF pauses when the window is hidden)
      img.style.opacity="1"; cont._cv.style.opacity="0"; cont._pill.style.opacity="0";
      setTimeout(function(){ if(cont._cv.parentNode)cont._cv.remove(); if(cont._pill.parentNode)cont._pill.remove(); },800);
    };
    img.src=cont._finalUrl;
  }
  function buildVideo(el,url,name,bytes){
    try{
      injectSkin();
      var wrap=document.createElement("div"); wrap.className="claude-inline-video";
      wrap.style.cssText="margin:8px 0;max-width:min(640px,100%);border-radius:12px;overflow:hidden;background:#000;border:1px solid rgba(128,128,128,.25);box-shadow:0 1px 3px rgba(0,0,0,.3)";
      var mc=document.createElement("media-controller"); mc.className="plyr-skin";
      var v=document.createElement("video"); v.setAttribute("slot","media"); v.playsInline=true; v.preload="metadata"; v.src=url;
      var g=document.createElement("media-gesture-receiver"); g.setAttribute("slot","gestures-chrome");
      var cp=document.createElement("media-play-button"); cp.setAttribute("slot","centered-chrome"); cp.className="center-play";
      var cbar=document.createElement("media-control-bar");
      cbar.innerHTML='<media-play-button></media-play-button><div class="vol"><media-mute-button></media-mute-button><media-volume-range></media-volume-range></div><media-time-display></media-time-display><media-time-range></media-time-range><media-duration-display></media-duration-display><media-fullscreen-button></media-fullscreen-button>';
      mc.appendChild(v); mc.appendChild(g); mc.appendChild(cp); mc.appendChild(cbar);
      var meta=document.createElement("div");
      meta.style.cssText="display:flex;align-items:center;gap:8px;padding:6px 10px;font:12px/1.4 ui-sans-serif,system-ui,sans-serif;color:#9aa0a6;background:rgba(128,128,128,.08)";
      var label=document.createElement("span"); label.textContent=name; label.title=name;
      label.style.cssText="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
      var size=document.createElement("span"); size.textContent=human(bytes); size.style.cssText="flex:none;opacity:.75";
      var dl=document.createElement("a"); dl.textContent="Download"; dl.href=url; dl.download=name; dl.title="Save "+name;
      dl.style.cssText="flex:none;color:inherit;text-decoration:none;opacity:.85;cursor:pointer";
      dl.addEventListener("mouseenter",function(){dl.style.opacity="1"}); dl.addEventListener("mouseleave",function(){dl.style.opacity=".85"});
      meta.appendChild(label); meta.appendChild(size); meta.appendChild(dl);
      wrap.appendChild(mc); wrap.appendChild(meta);
      el.replaceWith(wrap);
    }catch(e){}
  }
  function scan(r){ if(r&&r.querySelectorAll) r.querySelectorAll('a[href^="http://127.0.0.1:8113/media/"],img[src^="http://127.0.0.1:8113/media/"]').forEach(swap); }

  // --- Library: a sidebar button (cloned from a real nav row) that opens a masonry grid of every generated image ---
  function ensureGalleryNav(){
    try{
      if(document.querySelector('[data-gallery-btn]')) return;
      var art=[].slice.call(document.querySelectorAll('button[data-row-main-button]')).find(function(b){ return /Artifacts/.test(b.textContent||""); });
      if(!art) return;
      var row=art.parentElement, clone=row.cloneNode(true);
      clone.setAttribute("data-gallery-btn","1");
      var btn=clone.querySelector('button[data-row-main-button]')||clone;
      btn.removeAttribute("data-roving-item");
      var w=document.createTreeWalker(btn, NodeFilter.SHOW_TEXT), t;
      while(t=w.nextNode()){ if(/Artifacts/.test(t.textContent)){ t.textContent=t.textContent.replace("Artifacts","Library"); break; } }
      var ic=btn.querySelector(".df-leading-slot")||btn.querySelector("svg");
      if(ic) ic.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.3"/><rect x="14" y="3" width="7" height="7" rx="1.3"/><rect x="3" y="14" width="7" height="7" rx="1.3"/><rect x="14" y="14" width="7" height="7" rx="1.3"/></svg>';
      btn.addEventListener("click", function(e){ e.preventDefault(); e.stopPropagation(); openGallery(); }, true);
      row.parentElement.insertBefore(clone, row.nextSibling);
    }catch(e){}
  }
  function openGallery(){
    if(document.getElementById("imggen-gallery")) return;
    var ov=document.createElement("div"); ov.id="imggen-gallery";
    ov.style.cssText="position:fixed;inset:0;z-index:999999;background:rgba(10,10,12,.93);backdrop-filter:blur(10px);display:flex;flex-direction:column;padding:26px 30px;overflow:auto";
    var head=document.createElement("div"); head.style.cssText="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;flex:none";
    head.innerHTML='<div style="font:600 22px ui-sans-serif,system-ui,sans-serif;color:#fff">Library</div>';
    var close=document.createElement("button"); close.textContent="✕";
    close.style.cssText="border:none;background:rgba(255,255,255,.08);color:#fff;width:34px;height:34px;border-radius:50%;font-size:15px;cursor:pointer";
    close.onclick=function(){ ov.remove(); };
    head.appendChild(close);
    var grid=document.createElement("div"); grid.style.cssText="columns:5 190px;column-gap:12px";
    var note=document.createElement("div"); note.style.cssText="color:#8a8a8a;font:14px ui-sans-serif,system-ui,sans-serif;margin-top:36px";
    ov.appendChild(head); ov.appendChild(grid); ov.appendChild(note);
    ov.onclick=function(e){ if(e.target===ov) ov.remove(); };
    document.addEventListener("keydown", function esc(e){ if(e.key==="Escape"){ ov.remove(); document.removeEventListener("keydown",esc); } });
    document.body.appendChild(ov);
    fetch("http://127.0.0.1:8113/gallery").then(function(r){return r.json()}).then(function(d){
      var imgs=(d&&d.images)||[];
      if(!imgs.length){ note.textContent="No pictures here."; return; }
      imgs.forEach(function(it){
        var card=document.createElement("div");
        card.style.cssText="break-inside:avoid;margin:0 0 12px;border-radius:12px;overflow:hidden;cursor:zoom-in;background:#121212;border:1px solid rgba(255,255,255,.06)";
        var im=new Image(); im.dataset.vidswapped="1"; im.loading="lazy"; im.src=it.url;
        im.style.cssText="display:block;width:100%;height:auto;transition:transform .2s";
        card.onmouseenter=function(){im.style.transform="scale(1.03)"}; card.onmouseleave=function(){im.style.transform="none"};
        card.onclick=function(){ lightbox(it.url); };
        card.appendChild(im); grid.appendChild(card);
      });
    }).catch(function(e){ note.textContent="Couldn't load the library ("+e.message+")"; });
  }
  function lightbox(url){
    var lb=document.createElement("div");
    lb.style.cssText="position:fixed;inset:0;z-index:1000000;background:rgba(0,0,0,.85);display:flex;align-items:center;justify-content:center;padding:40px;cursor:zoom-out";
    var im=new Image(); im.dataset.vidswapped="1"; im.src=url;
    im.style.cssText="max-width:92vw;max-height:88vh;border-radius:12px;box-shadow:0 10px 40px rgba(0,0,0,.6)";
    var dl=document.createElement("a"); dl.href=url; dl.download="image.png"; dl.dataset.vidswapped="1"; dl.textContent="Download";
    dl.style.cssText="position:fixed;bottom:28px;left:50%;transform:translateX(-50%);padding:8px 18px;border-radius:999px;background:rgba("+CORAL+",.92);color:#fff;font:600 13px ui-sans-serif,system-ui,sans-serif;text-decoration:none";
    dl.onclick=function(e){ e.stopPropagation(); };
    lb.appendChild(im); lb.appendChild(dl);
    lb.onclick=function(){ lb.remove(); };
    document.body.appendChild(lb);
  }

  function start(){ injectSkin(); scan(document); ensureGalleryNav(); setInterval(ensureGalleryNav,2000); new MutationObserver(function(ms){ for(var k=0;k<ms.length;k++){ var a=ms[k].addedNodes; for(var j=0;j<a.length;j++){ var n=a[j]; if(n.nodeType===1){ if(n.tagName==="A"||n.tagName==="IMG")swap(n); scan(n); } } } ensureGalleryNav(); }).observe(document.documentElement,{childList:true,subtree:true}); }
  if(document.body)start(); else addEventListener("DOMContentLoaded",start);
})();`;

const dbg = wc.debugger; globalThis.__pagePatchDebugger = dbg;
if (dbg.isAttached()) dbg.detach();   // clears any prior Fetch handlers + addScriptToEvaluateOnNewDocument from earlier arms
dbg.attach('1.3');
dbg.removeAllListeners('message');
await dbg.sendCommand('Page.enable');
await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: MEDIA_CHROME + '\n;\n' + VIDEO_OBSERVER });   // Media Chrome + the swap, every load
globalThis.__pagePatch = wc.id;
wc.reload();
return 'armed on wc ' + wc.id + ', page reloaded';

  },
  stop(ctx) {
    if (active) active.close();
    active = null;
    try { if (globalThis.__pagePatchDebugger && globalThis.__pagePatchDebugger.isAttached()) globalThis.__pagePatchDebugger.detach(); } catch (e) {}
    try { delete globalThis.__pagePatchDebugger; delete globalThis.__pagePatch; } catch (e) {}
  },
});
