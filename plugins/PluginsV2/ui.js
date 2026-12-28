(function () {
  if (window.__ClaudePluginsV2) { window.__ClaudePluginsV2.ensure(); return; }

  // PluginsV2 is this plugin's id in plugins.json. People only ever see TITLE.
  var SELF = 'PluginsV2';
  var TITLE = 'Venclave';
  var THEMES = 'Themes';   // it has a tab of its own instead of a card
  var KEY = 'data-plugins-v2';

  var queue = [];
  var plugins = [];
  var themes = [];
  var fonts = [];
  var view = 'plugins';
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
  var updates = null;   // what the Updates plugin says, see its status
  var ask = null;       // { card, mark, said } while the question about a release is shown

  // Lucide icons (ISC licence).
  var ICONS = {
    close: ['M18 6 6 18', 'm6 6 12 12'],
    folder: ['M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'],
    gear: ['M4 7h9', 'M17 7h3', 'M4 17h3', 'M11 17h9', 'M13 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0', 'M7 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0'],
    reload: ['M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8', 'M21 3v5h-5'],
    pen: ['M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z', 'm15 5 4 4'],
    back: ['m15 18-6-6 6-6'],
    copy: ['M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z', 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'],
    plus: ['M5 12h14', 'M12 5v14'],
    sun: ['M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z', 'M12 2v2', 'M12 20v2', 'm4.93 4.93 1.41 1.41', 'm17.66 17.66 1.41 1.41', 'M2 12h2', 'M20 12h2', 'm6.34 17.66-1.41 1.41', 'm19.07 4.93-1.41 1.41'],
    moon: ['M20.99 12.49a9 9 0 1 1-9.48-9.48c.4-.02.62.46.4.8a6 6 0 0 0 8.28 8.28c.34-.21.82-.01.8.4z'],
    search: ['m21 21-4.34-4.34', 'M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0z'],
  };

  // Colours are Claude's own theme values, so light and dark mode both follow the app.
  var CSS = `
    #venclave,#venclave-ask{--v-text:var(--cds-text-primary,#ffffffed);--v-dim:var(--cds-text-secondary,#ffffff91);--v-line:var(--cds-border-line,#ffffff1f);--v-hover:var(--cds-fill-ghost-hover,#ffffff13);--v-accent:var(--cds-fill-accent,#257de0);--v-bad:var(--cds-text-danger,#f49090)}
    #venclave{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.5);transition:opacity .14s ease-out;font:400 14px/1.45 var(--cds-font-sans,system-ui,"Segoe UI",sans-serif);color:var(--v-text)}
    #venclave.v-enter{opacity:0}
    #venclave *{box-sizing:border-box}
    #venclave svg{display:block;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
    #venclave button,#venclave input{font:inherit;color:inherit;margin:0}
    #venclave button{border:0;background:none;padding:0;cursor:pointer}
    #venclave button:disabled{cursor:default}
    #venclave :is(button,input):focus-visible{outline:2px solid var(--v-accent);outline-offset:2px}
    #venclave .v-box{width:min(920px,100%);height:min(760px,100%);display:flex;flex-direction:column;overflow:hidden;background:var(--cds-surface-2,#1f1f1f);border-radius:14px;box-shadow:0 0 0 1px var(--v-line),0 24px 64px rgba(0,0,0,.35)}
    #venclave .v-head{display:flex;align-items:center;gap:10px;padding:18px 16px 14px 22px}
    #venclave .v-mark{margin:-4px 0 0 -4px;padding:2px 4px 4px}
    #venclave h2{margin:0;font-size:18px;line-height:24px;font-weight:600}
    #venclave .v-count{color:var(--v-dim);padding-top:2px;margin-right:6px}
    #venclave .v-tools[hidden]{display:none}
    #venclave .v-icon{width:32px;height:32px;display:grid;place-items:center;border-radius:8px;color:var(--v-dim)}
    #venclave .v-icon:hover:not(:disabled){background:var(--v-hover);color:var(--v-text)}
    #venclave .v-tools{display:flex;align-items:center;gap:12px;padding:0 22px 16px}
    #venclave .v-search{position:relative;flex:1;min-width:0}
    #venclave .v-search svg{position:absolute;left:11px;top:10px;color:var(--v-dim);pointer-events:none}
    #venclave .v-search input{width:100%;height:36px;padding:0 12px 0 35px;border:0;border-radius:8px;background:var(--cds-fill-card,#ffffff08);box-shadow:inset 0 0 0 1px var(--v-line)}
    #venclave .v-search input:focus-visible{outline-offset:-1px;outline-width:1.5px}
    #venclave .v-search input::placeholder{color:var(--v-dim)}
    #venclave .v-tabs{display:flex;gap:2px}
    #venclave .v-tabs button{height:32px;padding:0 12px;border-radius:8px;color:var(--v-dim)}
    #venclave .v-tabs button:hover{color:var(--v-text)}
    #venclave .v-tabs button[aria-pressed="true"]{background:var(--v-hover);color:var(--v-text);font-weight:500}
    #venclave .v-updates{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;margin:-6px 22px 12px;min-height:28px;font-size:13px;color:var(--v-dim)}
    #venclave .v-updates[hidden]{display:none}
    #venclave .v-updates>span{flex:1;min-width:0;overflow-wrap:anywhere}
    #venclave .v-updates>button{height:28px;padding:0 10px;border-radius:8px;color:var(--v-text);background:var(--v-hover)}
    #venclave .v-new{flex:none;margin-right:auto;padding:1px 7px;border-radius:6px;font-size:12px;font-weight:500;color:var(--v-text);background:color-mix(in srgb,var(--cds-clay,#d97757) 32%,transparent)}
    #venclave .v-name:has(+.v-new){flex:0 1 auto}
    #venclave .v-note{margin:0 6px 8px 0;padding-left:9px;border-left:2px solid var(--v-line);font-size:12px;color:var(--v-dim)}
    /* The question lies beside the chat and takes no focus: nobody is stopped in the middle of a word. */
    #venclave-ask{position:fixed;top:56px;right:16px;z-index:2147482999;box-sizing:border-box;width:min(360px,calc(100vw - 32px));padding:16px;border-radius:14px;background:var(--cds-surface-popover,#303030);box-shadow:0 0 0 1px var(--v-line),0 16px 40px rgba(0,0,0,.3);font:400 14px/1.45 var(--cds-font-sans,system-ui,"Segoe UI",sans-serif);color:var(--v-text);transition:opacity .16s ease-out,transform .16s ease-out}
    #venclave-ask.v-enter{opacity:0;transform:translateY(-6px)}
    #venclave-ask .v-title{display:flex;align-items:center;gap:10px;font-weight:600}
    #venclave-ask p{margin:8px 0 0;font-size:13px;color:var(--v-dim);overflow-wrap:anywhere}
    #venclave-ask .v-answers{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}
    #venclave-ask .v-answers:empty{display:none}
    #venclave-ask button{height:32px;padding:0 14px;border:0;border-radius:8px;margin:0;font:inherit;font-weight:500;color:var(--v-text);background:var(--v-hover);cursor:pointer}
    #venclave-ask button.v-main{background:var(--v-accent);color:var(--cds-on-accent,#fff)}
    #venclave-ask button:hover{filter:brightness(1.1)}
    #venclave-ask button:focus-visible{outline:2px solid var(--v-accent);outline-offset:2px}
    #venclave .v-error{margin:0 22px 14px;padding:10px 12px;border-radius:8px;background:color-mix(in srgb,var(--v-bad) 12%,transparent);color:var(--v-bad);white-space:pre-wrap;overflow-wrap:anywhere}
    #venclave .v-error:empty{display:none}
    #venclave .v-list{flex:1;min-height:0;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));grid-auto-rows:min-content;gap:12px;padding:2px 22px 22px}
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
    #venclave .v-card{display:flex;flex-direction:column;min-width:0;min-height:128px;padding:14px 10px 8px 16px;border-radius:10px;background:var(--cds-fill-card,#ffffff08);box-shadow:inset 0 0 0 1px var(--v-line)}
    #venclave .v-top{display:flex;align-items:center;gap:10px;padding-right:6px}
    #venclave .v-name{flex:1;min-width:0;font-weight:600;overflow-wrap:anywhere}
    #venclave .v-desc{margin:4px 6px 8px 0;font-size:13px;color:var(--v-dim);overflow-wrap:anywhere}
    #venclave .v-list:has(.v-form){align-items:start}
    #venclave .v-form{display:flex;flex-direction:column;gap:8px;margin:2px 6px 8px 0;padding-top:10px;border-top:1px solid var(--v-line)}
    #venclave .v-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:28px;font-size:13px}
    #venclave .v-row>span{min-width:0;overflow-wrap:anywhere}
    #venclave .v-row input,#venclave .v-row select{width:130px;height:28px;padding:0 8px;border:0;border-radius:6px;background:var(--v-hover);color:inherit;font:inherit}
    #venclave .v-row input[type=color]{width:44px;padding:3px}
    #venclave .v-foot{display:flex;align-items:center;gap:8px;margin-top:auto;min-height:32px;font-size:12px;color:var(--v-dim)}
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
    @media (max-width:600px){#venclave .v-tools{flex-wrap:wrap}#venclave .v-search{flex-basis:100%}}
    @media (prefers-reduced-motion:reduce){#venclave,#venclave-ask,#venclave *,#venclave *::after{transition:none!important;animation:none!important}}
  `;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (tag === 'button') e.type = 'button';
    return e;
  }

  function icon(name, size) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    svg.setAttribute('aria-hidden', 'true');
    ICONS[name].forEach(function (d) {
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
    var style = el('style', '', CSS + VenclaveThemes.css);
    style.id = 'venclave-style';
    document.head.appendChild(style);
  }

  function shownName(p) { return p.name === SELF ? TITLE : p.name; }

  function stateText(p) {
    if (p.error) return p.error;
    if (p.isNew) return 'Off until you turn it on';
    if (p.name === SELF) return 'This panel, always on';
    if (p.core) return 'Built in, always on';
    if (p.enabled) return p.started ? 'Running' : 'On, not running';
    return 'Off';
  }

  function card(p) {
    var name = shownName(p);
    var c = el('div', 'v-card');
    c.setAttribute('data-plugin', p.name);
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
    top.appendChild(sw);
    c.appendChild(top);

    c.appendChild(el('div', 'v-desc', p.description || 'No description.'));
    var note = updates && updates.notes[p.name.toLowerCase()];
    if (note) c.appendChild(el('div', 'v-note', note));
    if (open[p.name] && p.settings && p.settings.length) c.appendChild(settingsForm(p, wait, send));

    var foot = el('div', 'v-foot');
    foot.appendChild(el('div', 'v-state' + (p.error && !wait ? ' v-bad' : ''), wait ? wait.text : stateText(p)));
    if (p.language) foot.appendChild(el('div', 'v-lang', p.language));
    if (p.settings && p.settings.length) {
      var gear = iconButton('gear', 'Settings of ' + name, function () { open[p.name] = !open[p.name]; react('blink'); draw(); });
      gear.setAttribute('data-control', 'gear');
      gear.setAttribute('aria-expanded', String(!!open[p.name]));
      foot.appendChild(gear);
    }
    if (p.enabled && p.name !== SELF) {
      var reload = iconButton('reload', 'Reload ' + name, function () { send({ type: 'reload', name: p.name }, 'Reloading', true, true); });
      reload.setAttribute('data-control', 'reload');
      reload.disabled = !!wait;
      if (wait) reload.classList.add('v-busy');
      foot.appendChild(reload);
    }
    c.appendChild(foot);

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
      var row = el('label', 'v-row');
      row.appendChild(el('span', '', s.label));
      function save(chosen) {
        delete drafts[id];
        // Later: a field reports its change while the focus is still on its way to the next one.
        if (chosen !== s.value) send({ type: 'setting', name: p.name, key: s.key, value: chosen }, 'Saving', p.enabled, true, c.tagName === 'INPUT');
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
        c = el('input');
        c.type = s.type;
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
      .map(function (w) { return { name: w.name, description: w.description, enabled: false, settings: [], isNew: true }; }));
  }

  function when(at) {
    var d = new Date(at), time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? 'at ' + time : 'on ' + d.toLocaleDateString() + ' at ' + time;
  }
  function tell(what) { return function () { queue.push({ type: 'updates', what: what }); react('nod'); }; }

  function drawUpdates() {
    var line = panel.updates, u = updates;
    line.hidden = !u || view === 'themes';
    if (line.hidden) return;
    var said = [], buttons = [];
    if (u.busy === 'update') said.push('Updating Venclave.');
    else if (u.done) {
      said.push('Venclave ' + u.done.version + ' is installed.' + (u.done.restart ? ' Its own part works from the next start of Claude.' : ''));
      if (u.done.installer) buttons.push(['Open release page', 'page']);
    } else if (u.unfinished) said.push('An update is waiting for the next start of Claude.');
    else if (u.offer) {
      said.push('Venclave ' + u.offer.version + ' is out.');
      if (u.offer.files) buttons.push(['Update', 'update']);
      if (u.offer.installer) buttons.push(['Open release page', 'page']);
    }
    if (u.failed) said.push('The update did not work: ' + u.failed);
    if (u.busy === 'check') said.push('Looking on GitHub.');
    else if (u.busy !== 'update') {
      said.push((u.checked ? 'Last checked for updates ' + when(u.checked) + '.' : 'Not checked for updates yet.') + (u.quiet ? ' The last try did not get through.' : ''));
      buttons.push(['Check now', 'check']);
    }
    if (u.parts.length) said.push('Left alone, because you changed or linked something there: ' + u.parts.join(', ') + '.');
    if (u.heldParts.length) said.push('Not updated because of that: ' + u.heldParts.join(', ') + '.');
    var now = JSON.stringify([said, buttons]);
    if (line.said === now) return;   // a button keeps its focus
    line.said = now;
    line.textContent = '';
    line.appendChild(el('span', '', said.join(' ')));
    buttons.forEach(function (b) { var n = el('button', '', b[0]); n.addEventListener('click', tell(b[1])); line.appendChild(n); });
  }

  // What the card beside the chat says: { mood, title, text, answers: [[label, what]] }, the last answer being the main one.
  function question(u) {
    if (!u) return null;
    if (u.busy === 'update') return { mood: 'work', title: 'Updating Venclave', text: ['You can go on working.'], answers: [] };
    if (u.failed && u.unfinished) return { mood: 'sad', title: 'The update is not finished', text: [u.failed, 'The next start of Claude finishes it or takes it back.'], answers: [['OK', 'later']] };
    if (u.failed) return { mood: 'sad', title: 'The update did not work', text: ['Venclave works on as before. ' + u.failed], answers: [['Later', 'later'], ['Try again', 'update']] };
    var installer = 'The part inside Claude changed too. For that you need the new installer.';
    if (u.done) {
      if (u.done.seen) return null;
      var text = [u.done.restart ? 'Your plugins are up to date now. The rest works from the next start of Claude.' : 'Your plugins are up to date now.'];
      return { mood: 'cheer', title: 'Venclave ' + u.done.version + ' is installed', text: u.done.installer ? text.concat(installer) : text, answers: u.done.installer ? [['OK', 'later'], ['Open release page', 'page']] : [['OK', 'later']] };
    }
    if (!u.offer || u.later || u.unfinished) return null;
    var says = [], kept = u.offer.kept;
    if (u.offer.files) says.push('Do you want to update? Your settings and own files stay.' + (kept ? ' So ' + (kept === 1 ? 'does 1 part' : 'do ' + kept + ' parts') + ' of Venclave that you changed.' : '') + (u.offer.held ? ' Because of that ' + (u.offer.held === 1 ? '1 more waits.' : u.offer.held + ' more wait.') : ''));
    if (u.offer.installer) says.push(installer);
    return { mood: 'ask', title: 'Venclave ' + u.offer.version + ' is out', text: says, answers: [['Later', 'later']].concat(u.offer.installer ? [['Open release page', 'page']] : [], u.offer.files ? [['Update', 'update']] : []) };
  }

  function drawQuestion() {
    // Not in Claude's small windows, and not over the open panel, which says the same.
    var q = !panel && window.innerWidth >= 500 && window.innerHeight >= 400 ? question(updates) : null;
    if (!q) { if (ask) { ask.card.remove(); ask = null; } return; }
    var now = JSON.stringify(q);
    if (ask && ask.said === now && ask.card.isConnected) return;
    if (!ask || !ask.card.isConnected) {
      ensureStyle();
      ask = { card: el('div', 'v-enter'), mark: VenclaveMark.create(34, true) };
      ask.card.id = 'venclave-ask';
      ask.card.setAttribute('role', 'region');
      ask.card.setAttribute('aria-label', TITLE + ' update');
      ask.card.setAttribute('aria-live', 'polite');
      document.body.appendChild(ask.card);
      var card = ask.card;
      requestAnimationFrame(function () { card.classList.remove('v-enter'); });
    }
    ask.said = now;
    ask.card.textContent = '';
    var title = el('div', 'v-title');
    title.appendChild(ask.mark.el);
    title.appendChild(el('div', '', q.title));
    ask.card.appendChild(title);
    q.text.forEach(function (t) { ask.card.appendChild(el('p', '', t)); });
    var answers = el('div', 'v-answers');
    q.answers.forEach(function (a, i) {
      var b = el('button', i === q.answers.length - 1 ? 'v-main' : '', a[0]);
      b.addEventListener('click', tell(a[1]));
      answers.appendChild(b);
    });
    ask.card.appendChild(answers);
    ask.mark.play(q.mood);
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
    // A resting control can't keep the focus. It gets it back with the answer, unless the user moved on.
    if (focus && pending[focus.plugin]) panel.lost = focus;
    if (!focus && panel.lost && answered === panel.lost.plugin && active === document.body) focus = panel.lost;
    if (answered && panel.lost && answered === panel.lost.plugin) panel.lost = null;

    panel.error.textContent = error || '';
    drawUpdates();
    var cards = withNew().filter(function (p) { return p.name !== THEMES; });
    panel.count.textContent = loaded && view === 'plugins' ? cards.filter(function (p) { return p.enabled; }).length + ' of ' + cards.length + ' on' : '';
    panel.views.forEach(function (t) { t.setAttribute('aria-pressed', String(t.value === view)); });
    panel.tools.hidden = view === 'themes';
    list.classList.toggle('v-themes', view === 'themes');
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
    else shown.forEach(function (p) { list.appendChild(card(p)); });
    if (view === 'plugins' && !shown.length) list.appendChild(el('div', 'v-empty', !loaded ? 'Loading plugins' : plugins.length ? 'No plugins match.' : 'No plugins found.'));

    list.scrollTop = scroll;
    fade(list);
    if (focus && focus.control) {
      var again = list.querySelector('[data-plugin="' + CSS_escape(focus.plugin) + '"] [data-control="' + focus.control + '"]');
      if (again && !again.disabled) again.focus({ preventScroll: true });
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

  function CSS_escape(s) { return window.CSS && window.CSS.escape ? window.CSS.escape(s) : s; }

  function render(payload) {
    plugins = payload && Array.isArray(payload.plugins) ? payload.plugins : [];
    themes = payload && Array.isArray(payload.themes) ? payload.themes : themes;
    fonts = payload && Array.isArray(payload.fonts) ? payload.fonts : fonts;
    error = payload && payload.error ? String(payload.error) : null;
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
    panel.overlay.remove();
    panel = null;
    if (opener && opener.focus) opener.focus();
    opener = null;
    drawQuestion();
  }

  // Keys stay in the panel: Escape would otherwise also reach Claude, where it can stop a running answer.
  function onKey(e) {
    if (!panel) return;
    e.stopPropagation();
    if (e.isComposing) return;
    if (menuOpen()) return;   // the menu's own keys
    if (e.key === 'Escape') { e.preventDefault(); closePanel(); return; }
    if (e.key !== 'Tab') return;
    var all = panel.overlay.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)');
    var edge = e.shiftKey ? all[0] : all[all.length - 1];
    if (document.activeElement === edge || !panel.overlay.contains(document.activeElement)) {
      e.preventDefault();
      (e.shiftKey ? all[all.length - 1] : all[0]).focus();
    }
  }

  function openPanel() {
    if (panel) return;
    ensureStyle();
    opener = document.activeElement;
    query = '';
    filter = 'all';
    view = 'plugins';
    VenclaveThemes.reset();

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
    head.appendChild(el('h2', '', TITLE));
    head.appendChild(count);
    var views = el('div', 'v-views');
    var viewButtons = [['plugins', 'Plugins'], ['themes', 'Themes']].map(function (t) {
      var b = el('button', '', t[1]);
      b.value = t[0];
      b.addEventListener('click', function () {
        view = t[0];
        panel.list.scrollTop = 0;
        react('blink');
        draw();
        if (view === 'themes') queue.push({ type: 'refresh' });   // their files may have changed
      });
      views.appendChild(b);
      return b;
    });
    head.appendChild(views);
    head.appendChild(iconButton('folder', 'Open plugins folder', function () { queue.push({ type: 'folder' }); react('nod'); }));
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
    [head, tools, news, err, list].forEach(function (n) { box.appendChild(n); });
    overlay.appendChild(box);
    overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) closePanel(); });
    document.body.appendChild(overlay);

    panel = { overlay: overlay, list: list, error: err, count: count, tabs: tabButtons, views: viewButtons, tools: tools, updates: news, lost: null, mark: mark, mood: 'rest' };
    draw();
    drawQuestion();
    queue.push({ type: 'refresh' });
    requestAnimationFrame(function () { overlay.classList.remove('v-enter'); });
    mark.play('rest');
    watchPointer(overlay, mark);
    input.focus();
  }

  function findPluginsRow() {
    var buttons = document.querySelectorAll('button, a, [role=button]');
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      var text = (b.textContent || '').replace(/\s+/g, ' ').trim();
      if (!/^Plugins/.test(text) || text.length >= 20 || b.closest('[' + KEY + '], #venclave')) continue;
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
  window.addEventListener('resize', drawQuestion);
  ensure();

  window.__ClaudePluginsV2 = {
    ensure: ensure,
    open: openPanel,
    render: render,
    updates: function (now) {
      updates = now;
      if (panel) { draw(); queue.push({ type: 'refresh' }); }   // a plugin may have gone, or have new files
      drawQuestion();
    },
    poll: function () { return queue.length ? queue.shift() : null; },
    uninstall: function () {
      observer.disconnect();
      clearInterval(timer);
      clearTimeout(later);
      window.removeEventListener('keydown', onKey, true);
      closePanel();
      window.removeEventListener('resize', drawQuestion);
      updates = null;
      drawQuestion();
      var style = document.getElementById('venclave-style');
      if (style) style.remove();
      document.querySelectorAll('[' + KEY + ']').forEach(function (n) { n.remove(); });
      delete window.__ClaudePluginsV2;
    }
  };
})();
