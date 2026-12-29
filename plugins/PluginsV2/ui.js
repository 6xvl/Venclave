(function () {
  if (window.__ClaudePluginsV2) { window.__ClaudePluginsV2.ensure(); return; }

  // PluginsV2 is this plugin's id in plugins.json. People only ever see TITLE.
  var SELF = 'PluginsV2';
  var TITLE = 'Venclave';
  var THEMES = 'Themes';   // it has a tab of its own instead of a card
  var PROVIDERS = 'Providers';   // it has both: the card switches all of it
  var KEY = 'data-plugins-v2';
  var STILL = 'venclave-still';

  var queue = [];
  var plugins = [];
  var themes = [];
  var fonts = [];
  var view = 'plugins';
  var pages = window.__VenclavePages || (window.__VenclavePages = new Map());   // of other plugins: name to { title, draw(), opened() }
  var error = null;
  var loaded = false;
  var pending = Object.create(null);   // plugin name -> { text, enabled } until the app answers
  var open = Object.create(null);      // plugin name -> true while its settings are shown
  var drafts = Object.create(null);    // plugin name + setting -> text being typed, which a redraw must not lose
  var redrawing = false;
  var query = '';
  var filter = 'all';
  var panel = null;   // { overlay, list, error, count, tabs } while open
  var opener = null;
  var versions = {};
  var updates = null;   // what the Updates plugin says, see its status

  // Lucide icons (ISC licence).
  var ICONS = {
    wind: ['M12.8 19.6A2 2 0 1 0 14 16H2', 'M17.5 8a2.5 2.5 0 1 1 2 4H2', 'M9.8 4.4A2 2 0 1 1 11 8H2'],
    github: ['M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.500.080-1.250-.270-2.480-1-3.500.280-1.150.280-2.350 0-3.500 0 0-1 0-3 1.500-2.640-.500-5.360-.500-8 0C6 2 5 2 5 2c-.300 1.150-.300 2.350 0 3.500A5.400 5.400 0 0 0 4 9c0 3.500 3 5.500 6 5.500-.390.490-.680 1.050-.850 1.650-.170.600-.220 1.230-.150 1.850v4', 'M9 18c-4.510 2-5-2-7-2'],
    close: ['M18 6 6 18', 'm6 6 12 12'],
    folder: ['M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'],
    gear: ['M4 7h9', 'M17 7h3', 'M4 17h3', 'M11 17h9', 'M13 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0', 'M7 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0'],
    reload: ['M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8', 'M21 3v5h-5'],
    pen: ['M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z', 'm15 5 4 4'],
    back: ['m15 18-6-6 6-6'],
    next: ['m9 18 6-6-6-6'],
    copy: ['M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z', 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'],
    house: ['M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8', 'M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
    plus: ['M5 12h14', 'M12 5v14'],
    sun: ['M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z', 'M12 2v2', 'M12 20v2', 'm4.93 4.93 1.41 1.41', 'm17.66 17.66 1.41 1.41', 'M2 12h2', 'M20 12h2', 'm6.34 17.66-1.41 1.41', 'm19.07 4.93-1.41 1.41'],
    moon: ['M20.99 12.49a9 9 0 1 1-9.48-9.48c.4-.02.62.46.4.8a6 6 0 0 0 8.28 8.28c.34-.21.82-.01.8.4z'],
    search: ['m21 21-4.34-4.34', 'M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0z'],
  };

  // Colours are Claude's own theme values, so light and dark mode both follow the app.
  var CSS = `
    #venclave{--v-text:var(--cds-text-primary,#ffffffed);--v-dim:var(--cds-text-secondary,#ffffff91);--v-line:var(--cds-border-line,#ffffff1f);--v-hover:var(--cds-fill-ghost-hover,#ffffff13);--v-accent:var(--cds-fill-accent,#257de0);--v-bad:var(--cds-text-danger,#f49090)}
    #venclave{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.5);transition:opacity .14s ease-out;font:400 14px/1.45 var(--cds-font-sans,system-ui,"Segoe UI",sans-serif);color:var(--v-text)}
    #venclave.v-enter{opacity:0}
    #venclave *{box-sizing:border-box}
    #venclave svg{display:block;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
    #venclave button,#venclave input{font:inherit;color:inherit;margin:0}
    #venclave button{border:0;background:none;padding:0;cursor:pointer}
    #venclave button:disabled{cursor:default}
    /* The one hover for buttons: they turn inside out, so they stand out on glass, on blossoms and in every theme. */
    #venclave :is(.v-icon,.v-small,.v-tabs button,.v-views button,.v-updates>button){transition:background-color .16s ease-out,color .16s ease-out,opacity .16s ease-out,scale .16s ease-out}
    #venclave :is(.v-icon,.v-small,.v-tabs button:not([aria-pressed=true]),.v-views button:not([aria-pressed=true]),.v-updates>button):hover:not(:disabled){background:var(--v-text);color:var(--v-card);opacity:1}
    #venclave :is(.v-icon,.v-small,.v-tabs button,.v-views button,.v-updates>button):active:not(:disabled){scale:.94}
    #venclave :is(button,input,textarea):focus-visible{outline:2px solid var(--v-accent);outline-offset:2px}
    #venclave .v-box{width:min(920px,100%);height:min(760px,100%);display:flex;flex-direction:column;overflow:hidden;position:relative;isolation:isolate;gap:12px;padding:16px;--v-back:var(--cds-surface-1,#151515);--v-card:var(--cds-surface-2,#1f1f1f);--v-clay:var(--cds-clay,#d97757);background:radial-gradient(90% 70% at 85% 0,color-mix(in srgb,var(--v-clay) 26%,var(--v-back)),var(--v-back));border-radius:14px;box-shadow:0 0 0 1px var(--v-line),0 24px 64px rgba(0,0,0,.35)}
    #venclave .v-stage{position:absolute;inset:0;width:100%;height:100%;z-index:-1;animation:v-appear .5s ease-out}
    @keyframes v-appear{from{opacity:0}}
    #venclave .v-glass{position:relative;border-radius:12px;background:color-mix(in srgb,var(--v-card) 74%,transparent);box-shadow:inset 0 0 0 1px var(--v-line)}
    #venclave .v-live>.v-glass{background:none;box-shadow:none}
    #venclave .v-above{flex:none}
    #venclave .v-below{flex:1;min-height:0;display:flex;flex-direction:column}
    #venclave .v-head{display:flex;align-items:center;gap:8px;padding:12px 16px}
    #venclave .v-title{flex:1;min-width:0}
    #venclave .v-version{margin-left:8px;padding:1px 8px;border-radius:9px;font-size:12px;font-weight:500;vertical-align:2px;color:var(--v-dim);background:var(--v-hover)}
    #venclave .v-version:empty{display:none}
    #venclave .v-sub{color:var(--v-dim)}
    #venclave .v-head .v-icon{background:color-mix(in srgb,var(--v-card) 78%,transparent);color:var(--v-text)}
    #venclave .v-head .v-icon.v-off{color:var(--v-dim);opacity:.7}
    #venclave .v-facts{position:relative;margin:0;padding:10px 0;display:grid;grid-template-columns:repeat(4,1fr);border-top:1px solid var(--v-line)}
    #venclave .v-facts div{min-width:0;padding:0 16px;border-left:1px solid var(--v-line)}
    #venclave .v-facts div:first-child{border:0}
    #venclave .v-facts dt{font-size:12px;line-height:16px;color:var(--v-dim)}
    #venclave .v-facts dd{margin:0;line-height:20px;font-weight:600;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis}
    #venclave .v-bar{display:flex;align-items:center;gap:12px;padding:12px 16px}
    #venclave .v-mark{margin:-4px 0 0 -4px;padding:2px 4px 4px}
    #venclave h2{margin:0;font-size:18px;line-height:24px;font-weight:600}
    #venclave .v-count{margin-left:auto;color:var(--v-dim);font-size:13px}
    #venclave .v-tools[hidden]{display:none}
    #venclave .v-icon{width:32px;height:32px;display:grid;place-items:center;border-radius:8px;color:var(--v-dim)}
    #venclave .v-tools{display:flex;align-items:center;gap:12px;padding:0 16px 12px}
    #venclave .v-search{position:relative;flex:1;min-width:0}
    #venclave .v-search svg{position:absolute;left:11px;top:10px;color:var(--v-dim);pointer-events:none}
    #venclave .v-search input{width:100%;height:36px;padding:0 12px 0 35px;border:0;border-radius:8px;background:var(--cds-fill-card,#ffffff08);box-shadow:inset 0 0 0 1px var(--v-line)}
    #venclave .v-search input:focus-visible{outline-offset:-1px;outline-width:1.5px}
    #venclave .v-search input::placeholder{color:var(--v-dim)}
    #venclave .v-tabs{display:flex;gap:2px}
    #venclave .v-tabs button{height:32px;padding:0 12px;border-radius:8px;color:var(--v-dim)}
    #venclave .v-tabs button[aria-pressed="true"]{background:var(--v-hover);color:var(--v-text);font-weight:500}
    #venclave .v-updates{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;margin:-4px 16px 12px;min-height:28px;font-size:13px;color:var(--v-dim)}
    #venclave .v-updates[hidden]{display:none}
    #venclave .v-updates>span{flex:1;min-width:0;overflow-wrap:anywhere}
    #venclave .v-updates>button{height:28px;padding:0 10px;border-radius:8px;color:var(--v-text);background:var(--v-hover)}
    #venclave .v-new{flex:none;margin-right:auto;padding:1px 7px;border-radius:6px;font-size:12px;font-weight:500;color:var(--v-text);background:color-mix(in srgb,var(--cds-clay,#d97757) 32%,transparent)}
    #venclave .v-name:has(+.v-new){flex:0 1 auto}
    #venclave .v-note{margin:0 6px 8px 0;padding-left:9px;border-left:2px solid var(--v-line);font-size:12px;color:var(--v-dim)}
    #venclave .v-error{margin:0 16px 12px;padding:10px 12px;border-radius:8px;background:color-mix(in srgb,var(--v-bad) 12%,transparent);color:var(--v-bad);white-space:pre-wrap;overflow-wrap:anywhere}
    #venclave .v-error:empty{display:none}
    #venclave .v-list{flex:1;min-height:0;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));grid-auto-rows:min-content;gap:12px;padding:2px 16px 16px}
    #venclave .v-list{scrollbar-width:auto!important;scrollbar-color:auto!important;--v-above:0px;--v-below:0px;mask:linear-gradient(to bottom,transparent,#000 var(--v-above),#000 calc(100% - var(--v-below)),transparent) left/calc(100% - 12px) 100% no-repeat,linear-gradient(#000,#000) right/12px 100% no-repeat}
    #venclave .v-list::-webkit-scrollbar{width:12px}
    #venclave .v-list::-webkit-scrollbar-button{display:none}
    #venclave .v-list::-webkit-scrollbar-track{background:none;margin:4px 0 14px}
    #venclave .v-list::-webkit-scrollbar-thumb{border:4px solid transparent;border-radius:6px;background:var(--cds-fill-secondary-hover,#ffffff37) content-box}
    #venclave .v-list::-webkit-scrollbar-thumb:hover{background-color:var(--v-dim)}
    @supports not (appearance:base-select){#venclave option{background:var(--cds-surface-popover,#303030);color:var(--v-text)}}
    @supports (appearance:base-select){
      #venclave select,#venclave select::picker(select){appearance:base-select}
      #venclave select{display:inline-flex;align-items:center;white-space:nowrap;overflow:hidden}
      #venclave select::picker-icon{content:"";flex:none;width:6px;height:6px;margin:-4px 2px 0 auto;border:solid var(--v-dim);border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}
      #venclave select::picker(select){box-sizing:border-box;min-width:anchor-size(width);max-height:300px;margin:6px 0;padding:5px;overflow-y:auto;border:0;border-radius:12px;background:var(--cds-surface-popover,#303030);color:var(--v-text);box-shadow:inset 0 0 0 1px var(--v-line),0 12px 32px rgba(0,0,0,.35);scrollbar-width:none;opacity:0;transform:translateY(-4px);transition:opacity .12s,transform .12s,overlay .12s allow-discrete,display .12s allow-discrete}
      #venclave select:open::picker(select){opacity:1;transform:none}
      @starting-style{#venclave select:open::picker(select){opacity:0;transform:translateY(-4px)}}
      #venclave select option{display:flex;align-items:center;gap:8px;min-height:30px;padding:0 10px;border-radius:8px;background:none;color:inherit;font:500 13px/1.3 var(--cds-font-sans,system-ui);cursor:pointer}
      /* A row is gone before the edge can cut its text. */
      #venclave select option{animation:v-row linear both;animation-timeline:view()}
      @keyframes v-row{entry 0%{opacity:0}entry 65%{opacity:0}entry 100%{opacity:1}exit 0%{opacity:1}exit 35%{opacity:0}exit 100%{opacity:0}}
      #venclave select option:hover,#venclave select option:focus-visible{background:var(--v-hover);outline:0}
      #venclave select option::checkmark{order:1;margin-left:auto;content:"";width:9px;height:5px;border:solid var(--v-accent);border-width:0 0 2px 2px;transform:translateY(-2px) rotate(-45deg)}
      @media (prefers-reduced-motion:reduce){#venclave select::picker(select){transition:none}}
    }
    #venclave .v-empty{grid-column:1/-1;padding:72px 0;text-align:center;color:var(--v-dim)}
    #venclave .v-card{display:flex;flex-direction:column;min-width:0;min-height:104px;padding:12px 10px 10px 16px;border-radius:10px;background:var(--cds-fill-card,#ffffff08);box-shadow:inset 0 0 0 1px var(--v-line)}
    #venclave .v-card.v-on{background:linear-gradient(120deg,color-mix(in srgb,var(--v-clay) 13%,transparent),transparent 58%),var(--cds-fill-card,#ffffff08)}
    #venclave .v-card:has(>.v-glyph){position:relative;padding-left:64px}
    #venclave .v-glyph{position:absolute;left:16px;top:14px;width:36px;height:36px;display:grid;place-items:center;border-radius:9px;background:var(--v-hover);color:var(--v-dim)}
    #venclave .v-on>.v-glyph{background:color-mix(in srgb,var(--v-clay) 20%,transparent);color:color-mix(in oklab,var(--v-clay) 72%,var(--v-text))}
    #venclave .v-top{display:flex;align-items:center;gap:4px;min-height:24px;padding-right:6px}
    #venclave .v-top .v-icon{width:26px;height:26px;margin:-1px 0}
    #venclave .v-top .v-switch{margin-left:6px}
    #venclave .v-name{flex:1;min-width:0;font-weight:600;overflow-wrap:anywhere}
    #venclave .v-desc{margin:4px 6px 8px 0;font-size:13px;color:var(--v-dim);overflow-wrap:anywhere}
    #venclave .v-list:has(.v-form){align-items:start}
    #venclave .v-form{display:flex;flex-direction:column;gap:8px;margin:2px 6px 8px 0;padding-top:10px;border-top:1px solid var(--v-line)}
    #venclave .v-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:28px;font-size:13px}
    #venclave .v-row.v-row-wide{flex-direction:column;align-items:stretch}
    #venclave .v-row>span{min-width:0;overflow-wrap:anywhere}
    #venclave .v-row input,#venclave .v-row select{width:130px;height:28px;padding:0 8px;border:0;border-radius:6px;background:var(--v-hover);color:inherit;font:inherit}
    #venclave .v-row textarea{width:100%;min-height:110px;padding:8px;border:0;border-radius:6px;background:var(--v-hover);color:inherit;font:inherit;resize:vertical}
    #venclave .v-row input[type=color]{width:44px;padding:3px}
    #venclave .v-foot{display:flex;align-items:center;gap:8px;margin-top:auto;min-height:20px;font-size:12px;color:var(--v-dim)}
    #venclave .v-state{flex:1;min-width:0;overflow-wrap:anywhere}
    #venclave .v-state.v-bad{color:var(--v-bad)}
    #venclave .v-lang{flex:none;padding:1px 7px;border-radius:6px;background:var(--v-hover)}
    #venclave .v-switch{position:relative;flex:none;width:36px;height:20px;border-radius:10px;background:var(--cds-fill-secondary-hover,#ffffff37);transition:background .14s}
    #venclave .v-switch::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.3);transition:transform .14s ease-out}
    #venclave .v-switch[aria-checked="true"]{background:var(--v-accent)}
    #venclave .v-switch[aria-checked="true"]::after{transform:translateX(16px)}
    #venclave .v-switch:disabled{opacity:.45}
    #venclave .v-busy svg{animation:v-turn .8s linear infinite}
    @keyframes v-turn{to{transform:rotate(360deg)}}
    @media (max-width:600px){#venclave .v-tools{flex-wrap:wrap}#venclave .v-search{flex-basis:100%}#venclave .v-box{padding:10px}#venclave .v-head{gap:4px;padding:10px}#venclave :is(.v-sub,.v-facts){display:none}#venclave .v-views button{padding:0 9px!important}}
    @media (prefers-reduced-motion:reduce){#venclave,#venclave *,#venclave *::after{transition:none!important;animation:none!important}}
  `;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (tag === 'button') e.type = 'button';
    return e;
  }

  function icon(name, size) { return drawn(ICONS[name], size); }
  function drawn(paths, size) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    svg.setAttribute('aria-hidden', 'true');
    paths.forEach(function (d) {
      var p = document.createElementNS(ns, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    });
    return svg;
  }

  function iconButton(name, label, onClick) {
    var b = el('button', 'v-icon');
    b.title = label;
    b.setAttribute('aria-label', label);
    b.appendChild(icon(name, 16));
    b.addEventListener('click', onClick);
    return b;
  }

  function ensureStyle() {
    if (document.getElementById('venclave-style')) return;
    var style = el('style', '', CSS + VenclaveThemes.css + VenclaveProviders.css + (typeof VenclaveVoiceTab === 'undefined' ? '' : VenclaveVoiceTab.css));
    style.id = 'venclave-style';
    document.head.appendChild(style);
  }

  function shownName(p) { return p.name === SELF ? TITLE : p.title || p.name; }

  function stateText(p) {
    if (p.error || p.warning) return p.error || p.warning;
    if (p.isNew) return 'Off until you turn it on';
    if (p.name === SELF) return 'This panel, always on';
    if (p.core) return 'Built in, always on';
    return p.enabled && !p.started ? 'On, not running' : '';   // the switch says the rest
  }

  function card(p) {
    var name = shownName(p);
    var c = el('div', 'v-card');
    c.setAttribute('data-plugin', p.name);
    if (p.blocked) {
      c.appendChild(el('div', 'v-name', name));
      c.appendChild(el('div', 'v-state v-bad', p.error));
      var restore = el('button', 'v-small', p.error === 'Changed on this PC' ? 'Restore' : 'Move to backup');
      restore.onclick = function () { restore.disabled = true; queue.push({ type: 'restore', name: p.name }); };
      c.appendChild(restore);
      return c;
    }
    c.classList.toggle('v-on', !!p.enabled);
    if (typeof VenclaveIcons !== 'undefined') { var glyph = el('div', 'v-glyph'); glyph.appendChild(drawn(VenclaveIcons[p.name] || VenclaveIcons.other, 18)); c.appendChild(glyph); }
    var wait = pending[p.name];

    var top = el('div', 'v-top');
    top.appendChild(el('div', 'v-name', name));
    if (p.isNew) top.appendChild(el('div', 'v-new', 'New'));
    var sw = el('button', 'v-switch');
    sw.setAttribute('data-control', 'switch');
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-checked', String(wait ? wait.enabled : !!p.enabled));
    sw.setAttribute('aria-label', name);
    // Switching this panel off would also remove the only place to switch it back on.
    sw.disabled = !!p.core || p.name === SELF || !!wait;
    c.appendChild(top);

    c.appendChild(el('div', 'v-desc', p.description || 'No description.'));
    var note = updates && updates.notes[p.name.toLowerCase()];
    if (note) c.appendChild(el('div', 'v-note', note));
    if (open[p.name] && p.settings && p.settings.length) c.appendChild(settingsForm(p, wait, send));

    var foot = el('div', 'v-foot'), says = wait ? wait.text : stateText(p);
    if (says) foot.appendChild(el('div', 'v-state' + ((p.error || p.warning) && !wait ? ' v-bad' : ''), says));
    if (p.language) foot.appendChild(el('div', 'v-lang', p.language));
    if (p.settings && p.settings.length) {
      var gear = iconButton('gear', 'Settings of ' + name, function () { open[p.name] = !open[p.name]; react('blink'); draw(); });
      gear.setAttribute('data-control', 'gear');
      gear.setAttribute('aria-expanded', String(!!open[p.name]));
      top.appendChild(gear);
    }
    if (p.enabled && p.name !== SELF) {
      var reload = iconButton('reload', 'Reload ' + name, function () { send({ type: 'reload', name: p.name }, 'Reloading', true, true); });
      reload.setAttribute('data-control', 'reload');
      reload.disabled = !!wait;
      if (wait) reload.classList.add('v-busy');
      top.appendChild(reload);
    }
    top.appendChild(sw);
    if (foot.firstChild) c.appendChild(foot);

    // The plugin's controls rest until the app has answered this command.
    function send(command, text, enabled, reload, later) {
      pending[p.name] = { text: text, enabled: enabled, reload: reload, key: command.key, value: command.value };
      queue.push(command);
      react('work');
      if (later) setTimeout(draw, 0); else draw();
    }
    sw.addEventListener('click', function () {
      send({ type: 'set', name: p.name, enabled: !p.enabled }, p.enabled ? 'Turning off' : 'Turning on', !p.enabled);
    });
    return c;
  }

  // One control per setting, drawn from what the plugin declares. See schema.js for the kinds.
  function settingsForm(p, wait, send) {
    var form = el('div', 'v-form');
    p.settings.forEach(function (s) {
      var value = wait && wait.key === s.key ? wait.value : s.value;
      var id = p.name + '/' + s.key;
      var area = s.type === 'textarea' || (s.type === 'text' && /Text$/.test(s.key));
      var row = el('label', 'v-row' + (area ? ' v-row-wide' : ''));
      row.appendChild(el('span', '', s.label));
      function save(chosen) {
        delete drafts[id];
        // Later: a field reports its change while the focus is still on its way to the next one.
        if (chosen !== s.value) send({ type: 'setting', name: p.name, key: s.key, value: chosen }, 'Saving', p.enabled, true, /^(INPUT|TEXTAREA)$/.test(c.tagName));
      }
      var c;
      if (s.type === 'switch') {
        c = el('button', 'v-switch');
        c.setAttribute('role', 'switch');
        c.setAttribute('aria-checked', String(value));
        c.setAttribute('aria-label', s.label);
        c.addEventListener('click', function () { save(!s.value); });
      } else if (s.type === 'choice') {
        c = el('select');
        s.options.forEach(function (o) { var item = el('option', '', o); item.value = o; c.appendChild(item); });
        c.value = value;
        c.addEventListener('change', function () { save(c.value); });
      } else {
        c = el(area ? 'textarea' : 'input');
        if (area) c.rows = 6; else c.type = s.type;
        ['min', 'max'].forEach(function (k) { if (s[k] !== undefined) c.setAttribute(k, s[k]); });
        if (s.type === 'number') c.step = s.step === undefined ? 'any' : s.step;
        c.value = drafts[id] !== undefined ? drafts[id] : value;
        c.addEventListener('input', function () { drafts[id] = c.value; });
        // A redraw puts typed text into a new field, which then reports no change of its own when it is left.
        var sent = null;
        var commit = function () {
          if (redrawing || c.value === sent) return;
          sent = c.value;
          if (s.type !== 'number') { save(c.value); return; }
          if (c.value.trim() && c.checkValidity()) save(Number(c.value)); else { delete drafts[id]; c.value = s.value; react('no'); }
        };
        c.addEventListener('change', commit);
        c.addEventListener('blur', commit);
      }
      c.setAttribute('data-control', 'set ' + s.key);
      c.disabled = !!wait && (!wait.key || wait.key === s.key);   // while one is saved, the others can be used
      row.appendChild(c);
      form.appendChild(row);
    });
    return form;
  }

  // The mark says what happened. Typing only gets a small nod, and never breaks into a bigger reaction.
  function react(mood) {
    if (!panel) return;
    var at = performance.now();
    if (mood === 'nod' && (panel.mood === 'work' || panel.mood === 'nod') && at < panel.until) return;
    if (mood === 'ask' && panel.mood === 'ask') return;
    panel.mood = mood;
    panel.until = at + 1000 * (VenclaveMark.moods[mood][1] || 1e9);
    panel.mark.play(mood);
  }

  // Downloaded plugins nobody turned on yet are no plugins to the app: only Updates knows them.
  function withNew() {
    var names = plugins.map(function (p) { return p.name.toLowerCase(); });
    return plugins.concat((updates ? updates.waiting : []).filter(function (w) { return names.indexOf(w.name.toLowerCase()) < 0; })
      .map(function (w) { return { name: w.name, title: w.title, description: w.description, enabled: false, settings: [], isNew: true }; }));
  }

  function when(at) {
    var d = new Date(at), time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? 'at ' + time : 'on ' + d.toLocaleDateString() + ' at ' + time;
  }
  function tell(what) { return function () { queue.push({ type: 'updates', what: what }); react('nod'); }; }

  var CUTS = ' Finishing now cuts off answers from other providers, like Codex.';
  function drawUpdates() {
    var line = panel.updates, u = updates;
    line.hidden = !u || view !== 'plugins';
    if (line.hidden) return;
    var said = [], buttons = [];
    if (u.busy === 'update') said.push('Updating Venclave.');
    else if (u.done) {
      said.push('Venclave ' + u.done.version + ' is installed.' + (u.done.restart ? ' It works from the next start of Claude.' + CUTS : ''));
      if (u.done.restart) buttons.push(['Finish now', 'finish']);
      if (u.done.installer) buttons.push(['Open release page', 'page']);
    } else if (u.unfinished) { said.push('An update is waiting for the next start of Claude.' + CUTS); buttons.push(['Finish now', 'finish']); }
    else if (u.offer) {
      said.push('Venclave ' + u.offer.version + ' is out.');
      if (u.offer.files) buttons.push(['Update', 'update']);
      if (u.offer.installer) buttons.push(['Open release page', 'page']);
    }
    if (u.newer) said.push('Venclave ' + u.newer + ' is out too. Restart Claude to get it.');
    if (u.failed) said.push('The update did not work: ' + u.failed);
    if (u.busy === 'check') said.push('Looking on GitHub.');
    else if (u.busy !== 'update') {
      said.push((u.checked ? 'Last checked for updates ' + when(u.checked) + '.' : 'Not checked for updates yet.') + (u.quiet ? ' The last try did not get through.' : ''));
      buttons.push(['Check now', 'check']);
    }
    if (u.parts.length) said.push('Left alone, because you linked something there: ' + u.parts.join(', ') + '.');
    var now = JSON.stringify([said, buttons]);
    if (line.said === now) return;   // a button keeps its focus
    line.said = now;
    line.textContent = '';
    line.appendChild(el('span', '', said.join(' ')));
    buttons.forEach(function (b) { var n = el('button', '', b[0]); n.addEventListener('click', tell(b[1])); line.appendChild(n); });
  }

  function shownAny() { return !!panel.list.querySelector('.v-card'); }

  // It turns toward the pointer, likes what switches on, and is wary of what switches off.
  function watchPointer(overlay, mark) {
    overlay.addEventListener('pointermove', function (e) {
      var r = mark.el.getBoundingClientRect();
      mark.feel('look', Math.max(-1, Math.min(1, (e.clientX - r.left - r.width / 2) / 350)));
      var b = e.target.closest('button');
      var off = b && (b.getAttribute('aria-checked') === 'true' || b.getAttribute('aria-label') === 'Close');
      mark.feel('perk', !b || b.disabled ? 0 : off ? -1 : 1);
    });
    overlay.addEventListener('pointerleave', function () { ['look', 'perk', 'press'].forEach(function (k) { mark.feel(k, 0); }); });
    overlay.addEventListener('pointerdown', function () { panel.held = true; }, true);
    var release = function () {
      setTimeout(function () {   // after the click that belongs to it
        if (!panel) { ['pointerup', 'pointercancel'].forEach(function (n) { window.removeEventListener(n, release, true); }); return; }
        panel.held = false;
        var wait = panel.wait;
        panel.wait = null;
        if (wait) draw(wait.answered);
      }, 0);
    };
    ['pointerup', 'pointercancel'].forEach(function (n) { window.addEventListener(n, release, true); });
    overlay.addEventListener('pointerdown', function (e) { if (e.target.closest('button')) mark.feel('press', 1); });
    ['pointerup', 'pointercancel'].forEach(function (n) { overlay.addEventListener(n, function () { mark.feel('press', 0); }); });
  }

  function menuOpen() {
    return Array.from(panel.list.querySelectorAll('select')).some(function (s) { try { return s.matches(':open'); } catch (e) { return false; } });
  }

  // answered: the app's answer to a click on that plugin just came in.
  function draw(answered) {
    if (!panel) return;
    // Rebuilding the list between press and release would take the click away. It waits for the release.
    if (panel.held) { panel.wait = { answered: answered || panel.wait && panel.wait.answered }; return; }
    // It would shut an open menu too, so it waits for that as well.
    if (menuOpen()) {
      panel.wait = { answered: answered || panel.wait && panel.wait.answered };
      clearTimeout(panel.later);
      panel.later = setTimeout(function () {
        var wait = panel && panel.wait;
        if (!wait) return;
        panel.wait = null;
        draw(wait.answered);
      }, 100);
      return;
    }
    var list = panel.list;
    var scroll = list.scrollTop;
    var active = document.activeElement;
    var focus = list.contains(active) && active.getAttribute('data-control') && { plugin: active.closest('[data-plugin]').getAttribute('data-plugin'), control: active.getAttribute('data-control') };
    var place = focus && active.tagName === 'TEXTAREA' && [active.selectionStart, active.selectionEnd, active.scrollTop, active.style.height];
    // A resting control can't keep the focus. It gets it back with the answer, unless the user moved on.
    if (focus && pending[focus.plugin]) panel.lost = focus;
    if (!focus && panel.lost && answered === panel.lost.plugin && active === document.body) focus = panel.lost;
    if (answered && panel.lost && answered === panel.lost.plugin) panel.lost = null;

    panel.error.textContent = [error].concat(plugins.filter(function (p) { return p.core; }).map(function (p) { return p.warning || p.error; })).filter(Boolean).join(' ');
    drawUpdates();
    drawFacts();
    if (panel.scene) recolour();
    var cards = withNew().filter(function (p) { return !p.core && p.name !== THEMES; });
    panel.count.textContent = loaded && view === 'plugins' ? cards.filter(function (p) { return p.enabled; }).length + ' of ' + cards.length + ' on' : '';
    drawViews();
    panel.views.forEach(function (t) { t.setAttribute('aria-pressed', String(t.value === view)); });
    panel.tools.hidden = view !== 'plugins';
    list.classList.toggle('v-themes', view === 'themes');
    list.classList.toggle('v-providers', view === 'providers');
    panel.tabs.forEach(function (t) { t.setAttribute('aria-pressed', String(t.value === filter)); });

    var words = query.trim().toLowerCase();
    var shown = cards.filter(function (p) {
      if (filter === 'on' && !p.enabled || filter === 'off' && p.enabled) return false;
      return (shownName(p) + ' ' + (p.description || '')).toLowerCase().indexOf(words) >= 0;
    }).sort(function (a, b) { return shownName(a).localeCompare(shownName(b)); });

    redrawing = true;   // taking a field out of the page fires its change event: that isn't the user's
    list.textContent = '';
    redrawing = false;
    if (view === 'themes') drawThemes(list);
    else if (view === 'providers') drawProviders(list);
    else if (view === 'voice') VenclaveVoiceTab.fill(list, { el: el, icon: icon, draw: draw, push: function (cmd) { queue.push(cmd); react('nod'); } });
    else if (pages.has(view)) { var own = el('div'); own.style.display = 'contents'; own.setAttribute('data-plugin', view + ' page'); own.appendChild(pages.get(view).draw()); list.appendChild(own); }
    else shown.forEach(function (p) { list.appendChild(card(p)); });
    if (view === 'plugins' && !shown.length) list.appendChild(el('div', 'v-empty', !loaded ? 'Loading plugins' : plugins.length ? 'No plugins match.' : 'No plugins found.'));

    list.scrollTop = scroll;
    fade(list);
    if (focus && focus.control) {
      var again = list.querySelector('[data-plugin="' + CSS_escape(focus.plugin) + '"] [data-control="' + CSS_escape(focus.control) + '"]');
      if (again && !again.disabled) {
        again.focus({ preventScroll: true });
        if (place) { again.style.height = place[3]; again.setSelectionRange(place[0], place[1]); again.scrollTop = place[2]; }
      }
    }
  }

  // What goes on above or below fades out there, instead of being cut off.
  function fade(list) {
    var below = list.scrollHeight - list.clientHeight - list.scrollTop;
    list.style.setProperty('--v-above', Math.min(28, list.scrollTop) + 'px');
    list.style.setProperty('--v-below', Math.max(0, Math.min(44, below)) + 'px');
  }

  function drawThemes(list) {
    var p = plugins.filter(function (x) { return x.name === THEMES; })[0];
    if (!p || p.error || !p.started || !themes.length) {
      list.appendChild(el('div', 'v-empty', !loaded ? 'Loading themes' : p && p.error || 'Themes are not running.'));
      return;
    }
    var box = el('div');
    box.setAttribute('data-plugin', THEMES);
    VenclaveThemes.fill(box, p, themes, { fonts: fonts,
      el: el, icon: icon, iconButton: iconButton, wait: pending[THEMES], error: error, redraw: function () { react('nod'); panel.list.scrollTop = 0; draw(); },
      push: function (command) { queue.push(command); react('nod'); },
      send: function (command, text) {
        pending[THEMES] = { text: text, enabled: true, key: command.key, value: command.value };
        queue.push(command);
        react('work');
        draw();
      },
    });
    list.appendChild(box);
  }

  function drawProviders(list) {
    var p = plugins.filter(function (x) { return x.name === PROVIDERS; })[0], box = el('div');
    box.setAttribute('data-plugin', PROVIDERS + ' tab');
    list.appendChild(box);
    VenclaveProviders.fill(box, {
      el: el, icon: icon, iconButton: iconButton, when: when, redraw: function () { draw(); }, redrawing: function () { return redrawing; },
      top: function () { panel.list.scrollTop = 0; react('blink'); },
      push: function (command) { queue.push(command); react('nod'); },
      say: function (text) { if (panel) panel.heard.textContent = text; },
      off: { busy: !!pending[PROVIDERS], error: p && p.error },
      turnOn: function () { pending[PROVIDERS] = { text: 'Turning on', enabled: true }; queue.push({ type: 'set', name: PROVIDERS, enabled: true }); react('work'); draw(); },
    });
  }

  function CSS_escape(s) { return window.CSS && window.CSS.escape ? window.CSS.escape(s) : s; }

  function render(payload) {
    plugins = payload && Array.isArray(payload.plugins) ? payload.plugins : [];
    themes = payload && Array.isArray(payload.themes) ? payload.themes : themes;
    fonts = payload && Array.isArray(payload.fonts) ? payload.fonts : fonts;
    error = payload && payload.error ? String(payload.error) : null;
    versions = payload && payload.versions || versions;
    loaded = true;
    var answered = payload && payload.answered;
    var was = answered && pending[answered];
    if (was) {
      var p = plugins.filter(function (x) { return x.name === answered; })[0];
      react(error || p && p.error ? 'sad' : was.reload ? 'nod' : p && p.enabled ? 'cheer' : 'no');
    }
    if (answered) delete pending[answered];
    else if (error) pending = Object.create(null);
    draw(answered);
  }

  function closePanel() {
    if (!panel) return;
    VenclaveProviders.reset();
    if (typeof VenclaveVoiceTab !== 'undefined') VenclaveVoiceTab.stop();
    if (panel.scene) panel.scene.stop();
    panel.overlay.remove();
    panel = null;
    if (opener && opener.focus) opener.focus();
    opener = null;
  }

  // Keys stay in the panel: Escape would otherwise also reach Claude, where it can stop a running answer.
  function onKey(e) {
    if (!panel) return;
    e.stopPropagation();
    if (e.isComposing) return;
    if (menuOpen()) return;   // the menu's own keys
    if (e.key === 'Escape') { e.preventDefault(); closePanel(); return; }
    if (e.key === 'Enter' && e.target.venEnter) { e.preventDefault(); e.target.venEnter(); return; }   // it never gets as far as the field
    if (e.key !== 'Tab') return;
    var all = panel.overlay.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled)');
    var edge = e.shiftKey ? all[0] : all[all.length - 1];
    if (document.activeElement === edge || !panel.overlay.contains(document.activeElement)) {
      e.preventDefault();
      (e.shiftKey ? all[all.length - 1] : all[0]).focus();
    }
  }

  // The glow of the theme that is on now; Claude's own colour without one.
  function glow() {
    var p = plugins.filter(function (x) { return x.name === THEMES; })[0], dark = document.documentElement.dataset.mode !== 'light';
    var set = p && p.settings && p.settings.filter(function (x) { return x.key === (dark ? 'dark' : 'light'); })[0];
    var t = set && themes.filter(function (x) { return x.id === set.value || x.name === set.value; })[0], c = t && t[dark ? 'dark' : 'light'];
    return c && c.glow || getComputedStyle(panel.box).getPropertyValue('--cds-clay').trim() || '#d97757';
  }

  // Another theme can be picked while the panel is open. Its colours reach the page a little after the answer.
  function recolour() {
    clearTimeout(panel.colours);
    panel.colours = setTimeout(function () {
      if (!panel || !panel.scene) return;
      var now = paint();
      if (now !== panel.paint) { panel.paint = now; panel.scene.again(); }
    }, 300);
  }
  function paint() { var s = getComputedStyle(panel.box); return [glow(), s.getPropertyValue('--v-back'), s.getPropertyValue('--v-card')].join(); }

  function moving() { try { return localStorage.getItem(STILL) !== '1'; } catch (e) { return true; } }
  function showMoving() {
    var label = moving() ? 'Stop the background' : 'Move the background';
    panel.wind.title = label;
    panel.wind.setAttribute('aria-label', label);
    panel.wind.classList.toggle('v-off', !moving());
  }

  function drawFacts() {
    var now = [['Claude', versions.claude], ['Electron', versions.electron], ['Chromium', versions.chromium], ['Node.js', versions.node]];
    panel.facts.textContent = '';
    now.forEach(function (f) { var d = el('div'); d.appendChild(el('dt', '', f[0])); d.appendChild(el('dd', '', f[1] || '')); panel.facts.appendChild(d); });
    panel.version.textContent = updates && updates.version ? updates.version.replace(/^v/, '') : '';
  }

  // Tabs come and go with the plugins they belong to.
  function drawViews() {
    var all = [['plugins', 'Plugins'], ['providers', 'Providers'], ['voice', 'Voice'], ['themes', 'Themes']];
    pages.forEach(function (p, name) { all.push([name, p.title]); });
    if (!all.some(function (t) { return t[0] === view; })) view = 'plugins';
    var key = all.join();
    if (panel.viewKey === key) return;
    panel.viewKey = key;
    panel.viewBox.textContent = '';
    panel.views = all.map(function (t) {
      var b = el('button', '', t[1]);
      b.value = t[0];
      b.addEventListener('click', function () { go(t[0]); });
      panel.viewBox.appendChild(b);
      return b;
    });
  }
  function go(to) {
    view = to;
    panel.list.scrollTop = 0;
    react('blink');
    draw();
    if (pages.has(view)) { if (pages.get(view).opened) pages.get(view).opened(); }
    else if (view === 'voice') queue.push({ type: 'voice', what: 'list' });
    else if (view !== 'plugins') queue.push({ type: 'refresh' });   // their files may have changed
  }

  function openPanel() {
    if (panel) return;
    ensureStyle();
    opener = document.activeElement;
    query = '';
    filter = 'all';
    view = 'plugins';
    VenclaveThemes.reset();
    VenclaveProviders.reset();

    var overlay = el('div', 'v-enter');
    overlay.id = 'venclave';
    var box = el('div', 'v-box');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', TITLE);

    var head = el('div', 'v-head');
    var count = el('div', 'v-count');
    var mark = VenclaveMark.create(42, true);
    var face = el('button', 'v-mark');
    face.setAttribute('aria-label', 'Venclave logo');
    face.tabIndex = -1;
    face.appendChild(mark.el);
    face.addEventListener('click', function () { mark.poke(); });
    head.appendChild(face);
    var title = el('div', 'v-title'), version = el('span', 'v-version');
    var h2 = el('h2', '', TITLE);
    h2.appendChild(version);
    title.appendChild(h2);
    title.appendChild(el('div', 'v-sub', 'Plugins for the Claude desktop app'));
    head.appendChild(title);
    var views = el('div', 'v-views');
    var bar = el('div', 'v-bar');
    bar.appendChild(views);
    bar.appendChild(count);
    var wind = iconButton('wind', '', function () { try { if (moving()) localStorage.setItem(STILL, '1'); else localStorage.removeItem(STILL); } catch (e) {} showMoving(); if (panel.scene) panel.scene.go(); });
    head.appendChild(wind);
    head.appendChild(iconButton('folder', 'Open plugins folder', function () { queue.push({ type: 'folder' }); react('nod'); }));
    head.appendChild(iconButton('github', 'Venclave on GitHub', function () { queue.push({ type: 'github' }); react('nod'); }));
    head.appendChild(iconButton('close', 'Close', closePanel));

    var tools = el('div', 'v-tools');
    var search = el('div', 'v-search');
    var input = el('input');
    input.type = 'text';
    input.placeholder = 'Search plugins';
    input.setAttribute('aria-label', 'Search plugins');
    input.addEventListener('input', function () { query = input.value; draw(); react(!shownAny() ? 'ask' : 'nod'); });
    search.appendChild(icon('search', 16));
    search.appendChild(input);
    var tabs = el('div', 'v-tabs');
    var tabButtons = [['all', 'All'], ['on', 'On'], ['off', 'Off']].map(function (t) {
      var b = el('button', '', t[1]);
      b.value = t[0];
      b.addEventListener('click', function () { filter = t[0]; react('blink'); draw(); });
      tabs.appendChild(b);
      return b;
    });
    tools.appendChild(search);
    tools.appendChild(tabs);

    var err = el('div', 'v-error');
    err.setAttribute('role', 'alert');
    var news = el('div', 'v-updates');
    news.setAttribute('role', 'status');
    var list = el('div', 'v-list');
    list.addEventListener('scroll', function () { fade(list); }, { passive: true });
    var sizes = new ResizeObserver(function () { fade(list); });
    sizes.observe(list);
    // What is in it can grow later too, with a bigger font.
    new MutationObserver(function () { Array.from(list.children).forEach(function (n) { sizes.observe(n); }); fade(list); }).observe(list, { childList: true });
    var heard = el('div', 'v-heard');   // what a screen reader is told: it has to be there before there is something to say
    heard.setAttribute('role', 'status');
    var above = el('div', 'v-above v-glass'), facts = el('dl', 'v-facts'), below = el('div', 'v-below v-glass');
    above.appendChild(head);
    above.appendChild(facts);
    [bar, tools, news, err, list, heard].forEach(function (n) { below.appendChild(n); });
    box.appendChild(above);
    box.appendChild(below);
    overlay.appendChild(box);
    overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) closePanel(); });
    document.body.appendChild(overlay);

    panel = { overlay: overlay, list: list, error: err, count: count, tabs: tabButtons, views: [], viewBox: views, viewKey: '', tools: tools, updates: news, heard: heard, lost: null, mark: mark, mood: 'rest', box: box, facts: facts, version: version, wind: wind, scene: null };
    showMoving();
    draw();
    queue.push({ type: 'refresh' });
    requestAnimationFrame(function () { overlay.classList.remove('v-enter'); });
    mark.play('rest');
    watchPointer(overlay, mark);
    input.focus();
    // The graphics card is still painting the panel for the first time. Asking it for more before that is done stops the page.
    var mine = panel;
    if (typeof VenclaveScene !== 'undefined') setTimeout(function () {
      if (panel !== mine) return;
      panel.paint = paint();
      panel.scene = VenclaveScene.start(box, { top: above, foot: facts, body: below }, { glow: glow, moving: moving, live: function (on) { box.classList.toggle('v-live', on); } });
    }, 200);
  }

  function findPluginsRow() {
    var buttons = document.querySelectorAll('button, a, [role=button]');
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      var text = (b.textContent || '').replace(/\s+/g, ' ').trim();
      if (!/^Plugins/.test(text) || text.length >= 20 || b.closest('[' + KEY + '], #venclave, [role=dialog]')) continue;   // Claude's settings have a Plugins row too
      var row = b.closest('li') || b.parentElement;
      if (row) return row;
    }
    return null;
  }

  // The sidebar entry is a copy of Claude's own Plugins row, with our name and icon.
  function ensure() {
    ensureStyle();
    if (document.querySelector('[' + KEY + ']')) return;
    var row = findPluginsRow();
    if (!row) return;
    var clone = row.cloneNode(true);
    clone.setAttribute(KEY, '1');
    var btn = clone.querySelector('button, a, [role=button]') || clone;
    ['data-roving-item', 'data-nav-item', 'aria-current'].forEach(function (a) { btn.removeAttribute(a); });
    clone.querySelectorAll('[id]').forEach(function (n) { n.removeAttribute('id'); });

    var walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT, null);
    var node, named = false;
    while (!named && (node = walker.nextNode())) {
      if (node.nodeValue.indexOf('Plugins') < 0) continue;
      node.nodeValue = node.nodeValue.replace('Plugins', TITLE);
      named = true;
    }
    if (!named) btn.appendChild(document.createTextNode(TITLE));

    var glyph = btn.querySelector('[data-cds="Icon"]');
    if (glyph) {
      var mark = VenclaveMark.create(24);
      btn.addEventListener('pointerenter', function () { mark.feel('perk', 1); });
      btn.addEventListener('pointerleave', function () { mark.feel('perk', 0); mark.feel('press', 0); });
      btn.addEventListener('pointerdown', function () { mark.feel('press', 1); });
      btn.addEventListener('pointerup', function () { mark.feel('press', 0); mark.play('nod'); });
      glyph.textContent = '';
      glyph.appendChild(mark.el);
    }

    btn.setAttribute('title', TITLE);
    btn.setAttribute('aria-label', TITLE);
    btn.addEventListener('click', function (e) { e.preventDefault(); e.stopImmediatePropagation(); openPanel(); }, true);
    row.parentElement.insertBefore(clone, row.nextSibling);
  }

  // Claude's row can be away for long (a closed sidebar), and a working chat changes the page all the time. Every search reads
  // all buttons, so after one in vain the next waits half a second.
  var REST = 500, looked = -REST, later = 0;
  function look() { clearTimeout(later); later = 0; looked = performance.now(); ensure(); if (document.querySelector('[' + KEY + ']')) looked = -REST; }
  function changed() {
    if (later) return;
    var wait = looked + REST - performance.now();
    if (wait <= 0) look(); else later = setTimeout(look, wait);
  }
  var observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  var timer = setInterval(ensure, 2000);
  window.addEventListener('keydown', onKey, true);
  ensure();

  window.__ClaudePluginsV2 = {
    ensure: ensure,
    open: function (at) { openPanel(); if (pages.has(at)) go(at); },
    openVoice: function () { openPanel(); go('voice'); },
    voice: function (state, answer) { VenclaveVoiceTab.take(state, answer); if (panel && view === 'voice') draw(); },
    render: render,
    updates: function (now) {
      updates = now;
      if (panel) { draw(); queue.push({ type: 'refresh' }); }   // a plugin may have gone, or have new files
    },
    close: closePanel,
    page: function (name) { if (panel && (view === name || !panel.viewKey || panel.viewKey.indexOf(name) < 0 || !pages.has(name))) draw(); },
    providers: function (now, answer) { VenclaveProviders.take(now, answer); if (panel && view === 'providers') draw(); },
    poll: function () { return queue.length ? queue.shift() : null; },
    uninstall: function () {
      observer.disconnect();
      clearInterval(timer);
      clearTimeout(later);
      window.removeEventListener('keydown', onKey, true);
      closePanel();
      var style = document.getElementById('venclave-style');
      if (style) style.remove();
      document.querySelectorAll('[' + KEY + ']').forEach(function (n) { n.remove(); });
      delete window.__ClaudePluginsV2;
    }
  };
})();
