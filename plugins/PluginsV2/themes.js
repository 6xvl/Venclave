// The Themes tab: mode, themes with a light and a dark ball each, an editor for own ones, and settings for interface and
// fonts. It only shows what the Themes plugin says and sends what is chosen; the styles themselves are made there.
var VenclaveThemes = (function () {

  var CSS = `
    #venclave .v-views{display:flex;gap:2px;flex:1}
    #venclave .v-views button{height:32px;padding:0 12px;border-radius:8px;color:var(--v-dim)}
    #venclave .v-views button:hover{color:var(--v-text)}
    #venclave .v-views button[aria-pressed="true"]{background:var(--v-hover);color:var(--v-text);font-weight:500}
    #venclave .v-list.v-themes{display:block;padding-top:4px}
    #venclave .v-part{display:flex;align-items:center;gap:8px;min-height:32px;margin:0 2px 10px}
    #venclave .v-part:not(:first-child){margin-top:32px}
    #venclave .v-part h3{flex:1;margin:0;font-size:16px;line-height:20px;font-weight:600}
    #venclave .v-small{display:flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:8px;font-size:13px;font-weight:500;box-shadow:inset 0 0 0 1px var(--v-line)}
    #venclave .v-small:hover{background:var(--v-hover)}
    #venclave .v-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}
    #venclave .v-more-button{margin:10px 0}
    @media (prefers-reduced-motion:no-preference){
      #venclave .v-more-in>.v-theme{animation:v-more-in 160ms cubic-bezier(.2,0,0,1) var(--v-delay) backwards}
    }
    @keyframes v-more-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
    #venclave .v-theme{display:flex;flex-direction:column;min-width:0;padding:16px 10px 8px 14px;border-radius:12px;background:var(--cds-fill-card,#ffffff08);box-shadow:inset 0 0 0 1px var(--v-line)}
    #venclave .v-balls{display:flex;justify-content:center;gap:22px;padding:4px 4px 14px 0}
    #venclave .v-ball{position:relative;width:54px;height:54px;border-radius:50%;box-shadow:inset 0 0 0 1px rgba(128,128,128,.25);transition:transform .16s ease-out}
    #venclave .v-ball:hover:not(:disabled){transform:scale(1.06)}
    #venclave .v-ball[aria-checked="true"]{outline:2px solid var(--v-accent);outline-offset:4px}
    #venclave .v-ball:focus-visible{outline:2px solid var(--v-text);outline-offset:4px}
    #venclave .v-badge{position:absolute;right:-5px;bottom:-5px;width:20px;height:20px;display:grid;place-items:center;border-radius:50%;background:var(--cds-surface-2,#1f1f1f);color:var(--v-text)}
    #venclave .v-under{display:flex;align-items:center;min-height:32px}
    #venclave .v-under .v-name{font-size:14px}
    #venclave .v-rows{display:flow-root;border-radius:12px;background:var(--cds-fill-card,#ffffff08);box-shadow:inset 0 0 0 1px var(--v-line)}
    #venclave .v-line{display:flex;align-items:center;gap:12px;padding:14px 16px}
    #venclave .v-line~.v-line{border-top:1px solid var(--v-line)}
    #venclave .v-line>div{flex:1;min-width:0}
    #venclave .v-line b{display:block;font-weight:500}
    #venclave .v-line small{display:block;font-size:13px;color:var(--v-dim)}
    #venclave .v-line>.v-pick{position:relative;flex:none}
    #venclave .v-pick select{width:176px;height:32px;padding:0 12px;border:0;border-radius:8px;background:var(--cds-fill-card,#ffffff08);box-shadow:inset 0 0 0 1px var(--v-line);color:inherit;font:inherit;font-size:13px;font-weight:500;cursor:pointer}
    #venclave .v-pick.v-short select{width:104px}
    #venclave .v-pick select:hover{background:var(--v-hover)}
    #venclave .v-line output{min-width:48px;padding:3px 0;text-align:center;border-radius:6px;background:var(--v-hover);font-size:12px;font-variant-numeric:tabular-nums}
    #venclave .v-line input[type=range]{appearance:none;width:150px;height:16px;background:none;cursor:pointer}
    #venclave .v-line input[type=range]::-webkit-slider-runnable-track{height:4px;border-radius:2px;background:linear-gradient(to right,var(--v-accent) var(--v-at),var(--cds-fill-secondary-hover,#ffffff37) var(--v-at))}
    #venclave .v-line input[type=range]::-webkit-slider-thumb{appearance:none;width:16px;height:16px;margin-top:-6px;border-radius:50%;background:var(--cds-surface-2,#1f1f1f);border:2px solid var(--v-accent)}
    #venclave .v-try{margin:0 14px 14px;padding:12px 14px;overflow:hidden;border-radius:10px;background:var(--cds-surface-0,#0b0b0b);box-shadow:inset 0 0 0 1px var(--v-line)}
    #venclave .v-try i{font-style:normal}
    #venclave .v-code{padding:0;white-space:pre;line-height:1.6}
    #venclave .v-code>div{padding:0 14px}
    #venclave .v-code>div:first-child{display:flex;gap:10px;padding:10px 14px;background:var(--v-hover);font:500 13px/1.45 var(--cds-font-sans,system-ui)}
    #venclave .v-code>div:first-child>span:first-child{flex:1}
    #venclave .v-code>div:last-child{padding-bottom:8px}
    #venclave .v-code .v-gone{background:color-mix(in srgb,#f85149 20%,transparent);box-shadow:inset 3px 0 #f85149}
    #venclave .v-code .v-new{background:color-mix(in srgb,#3fb950 20%,transparent);box-shadow:inset 3px 0 #3fb950}
    #venclave .v-wrap.v-code{white-space:pre-wrap;overflow-wrap:anywhere}
    #venclave .v-term{white-space:pre;line-height:1.6}
    #venclave .c-red{color:#f0716a}#venclave .c-green{color:#3fb968}#venclave .c-blue{color:#4a9eea}#venclave .c-pink{color:#dd6fb0}#venclave .c-gold{color:#cf9b34}#venclave .c-dim{color:var(--v-dim)}
    #venclave .v-modes{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
    #venclave .v-mode{padding:8px 8px 0!important;border-radius:12px;background:var(--cds-fill-card,#ffffff08)!important;box-shadow:inset 0 0 0 1px var(--v-line);color:var(--v-dim)!important;font-size:13px!important}
    #venclave .v-mode[aria-checked="true"]{box-shadow:inset 0 0 0 2px var(--v-accent);color:var(--v-text)!important;font-weight:600}
    #venclave .v-mode>span:last-child{display:block;padding:7px 0 9px}
    #venclave .v-two{position:relative;display:block}
    #venclave .v-two>.v-mini+.v-mini{position:absolute;inset:0;clip-path:inset(0 0 0 50%)}
    #venclave .v-mini{display:flex;height:128px;overflow:hidden;border-radius:8px;box-shadow:inset 0 0 0 1px rgba(128,128,128,.22)}
    #venclave .v-mini u{display:block;height:6px;border-radius:3px;text-decoration:none}
    #venclave .v-mini>span:first-child{width:22%;padding:10px 7px;display:flex;flex-direction:column;gap:7px}
    #venclave .v-mini>span:last-child{position:relative;flex:1;padding:14px 12px;display:flex;flex-direction:column;gap:7px}
    #venclave .v-mini .v-say{align-self:flex-end;width:34%;height:11px;border-radius:6px}
    #venclave .v-mini .v-box2{position:absolute;left:12px;right:12px;bottom:10px;height:18px;display:flex;align-items:center;justify-content:space-between;padding:0 4px 0 7px;border-radius:6px}
    #venclave .v-mini .v-box2 b{width:10px;height:10px;border-radius:50%}
    #venclave .v-edit{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:16px;align-items:start}
    #venclave .v-edit .v-mini{height:230px;border-radius:12px}
    #venclave .v-edit .v-mini u{height:9px}
    #venclave .v-line input[type=color]{width:34px;height:28px;padding:0;border:0;border-radius:8px;background:none;cursor:pointer}
    #venclave .v-line input[type=color]::-webkit-color-swatch-wrapper{padding:0}
    #venclave .v-line input[type=color]::-webkit-color-swatch{border:0;border-radius:8px;box-shadow:inset 0 0 0 1px rgba(128,128,128,.35)}
    #venclave .v-line input[type=text]{width:190px;height:32px;padding:0 10px;border:0;border-radius:8px;background:var(--v-hover)}
    #venclave .v-line input.v-hex{width:88px;height:28px;font-family:var(--cds-font-mono,Consolas,monospace);font-size:12px}
    #venclave .v-edit .v-line{padding:8px 14px}
    #venclave .v-small.v-main{background:var(--v-accent);color:var(--cds-on-accent,#fff);box-shadow:none}
    #venclave .v-small.v-main:hover{background:var(--v-accent);opacity:.9}
    @media (max-width:700px){#venclave .v-edit{grid-template-columns:1fr}#venclave .v-line{flex-wrap:wrap}}
  `;

  // Two soft lights on the theme's ground.
  function paint(c) {
    return 'radial-gradient(circle at 25% 80%,' + c.accent + ' 0%,transparent 62%),radial-gradient(circle at 78% 18%,' + c.glow + ' 0%,transparent 60%),' + c.back;
  }

  // Claude keeps its mode in the page's storage and listens for changes there, as when another window changes it.
  var kept = Object.keys(localStorage).filter(function (k) { return /themeMode$/i.test(k); })[0];
  var MODE = kept || 'LSS-userThemeMode';
  function mode() {
    var kept;
    try { kept = JSON.parse(localStorage.getItem(MODE)); } catch (e) {}
    kept = kept && kept.value !== undefined ? kept.value : kept;
    return kept === 'light' || kept === 'dark' ? kept : 'auto';
  }
  function setMode(to) {
    var before = localStorage.getItem(MODE), text = JSON.stringify({ value: to, tabId: 'venclave', timestamp: Date.now() });
    localStorage.setItem(MODE, text);
    var root = document.documentElement;
    root.dataset.mode = root.style.colorScheme = to === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : to;
    window.dispatchEvent(new StorageEvent('storage', { key: MODE, oldValue: before, newValue: text, storageArea: localStorage, url: location.href }));
  }

  // A small window in a theme's colours.
  function mini(el, c) {
    var m = el('span', 'v-mini'), side = el('span'), page = el('span');
    var bar = function (to, wide, colour, faint, cls) {
      var u = el('u', cls);
      u.style.cssText = 'width:' + wide + ';background:' + colour + ';opacity:' + faint;
      to.appendChild(u);
    };
    m.style.background = c.back;
    side.style.background = c.side;
    ['80%', '100%', '92%', '96%'].forEach(function (w, i) { bar(side, w, i === 1 ? c.accent : c.dim, i === 1 ? 0.55 : 0.28); });
    bar(page, '34%', c.card, 1, 'v-say');
    page.lastChild.style.boxShadow = 'inset 0 0 0 1px ' + c.dim + '44';
    bar(page, '62%', c.text, 0.75);
    bar(page, '78%', c.dim, 0.55);
    bar(page, '46%', c.dim, 0.55);
    var box = el('span', 'v-box2'), dot = el('b');
    box.style.cssText = 'background:' + c.card + ';box-shadow:inset 0 0 0 1px ' + c.dim + '44';
    bar(box, '34%', c.dim, 0.5);
    dot.style.background = c.accent;
    box.appendChild(dot);
    page.appendChild(box);
    m.appendChild(side);
    m.appendChild(page);
    return m;
  }

  // Pieces of text with a colour each: "c-red|text".
  function coloured(el, cls, lines) {
    var d = el('div', cls);
    lines.forEach(function (line) {
      var row = el('div', line.cls || '');
      (line.parts || line).forEach(function (p) {
        var at = p.indexOf('|');
        row.appendChild(el(at < 0 ? 'span' : 'i', at < 0 ? '' : p.slice(0, at), p.slice(at + 1)));
      });
      d.appendChild(row);
    });
    return d;
  }

  var COLOURS = [['back', 'Background'], ['side', 'Sidebar'], ['card', 'Cards and message box'], ['text', 'Text'], ['dim', 'Quiet text'], ['accent', 'Accent'], ['glow', 'Second colour of the ball']];
  var moreOpen = false;
  var draft = null;   // { id, name, light, dark, mode, saving } while a theme is made
  var copyOf = function (t, name) { return { id: t.id, name: name, light: Object.assign({}, t.light), dark: Object.assign({}, t.dark), mode: 'dark' }; };

  // kit: { el, icon, iconButton, send(command, text), push(command), redraw(), wait, error }
  function fill(list, plugin, themes, kit) {
    if (draft && draft.saving && !kit.wait) { if (kit.error) draft.saving = false; else draft = null; }
    if (draft) edit(list, plugin, kit); else page(list, plugin, themes, kit);
  }

  function part(list, kit, title, buttons) {
    var p = kit.el('div', 'v-part');
    p.appendChild(kit.el('h3', '', title));
    (buttons || []).forEach(function (b) { p.appendChild(b); });
    list.appendChild(p);
  }
  function small(kit, icon, text, control, run) {
    var b = kit.el('button', 'v-small', text);
    if (icon) b.insertBefore(kit.icon(icon, 14), b.firstChild);
    b.setAttribute('data-control', control);
    b.addEventListener('click', run);
    return b;
  }
  function line(rows, kit, title, about, controls) {
    var row = kit.el('div', 'v-line'), words = kit.el('div');
    words.appendChild(kit.el('b', '', title));
    if (about) words.appendChild(kit.el('small', '', about));
    row.appendChild(words);
    controls.forEach(function (c) { row.appendChild(c); });
    rows.appendChild(row);
  }

  function edit(list, plugin, kit) {
    var el = kit.el, c = draft[draft.mode];
    var save = small(kit, null, draft.saving ? 'Saving' : 'Save and use', 'save', function () {
      if (!draft.name.trim()) { name.focus(); return; }
      draft.saving = true;
      kit.send({ type: 'theme-save', name: plugin.name, id: draft.id, mode: draft.mode, theme: { name: draft.name, light: draft.light, dark: draft.dark } }, 'Saving');
    });
    save.classList.add('v-main');
    save.disabled = !!draft.saving;
    var modes = el('div', 'v-views');
    modes.style.flex = 'none';
    ['light', 'dark'].forEach(function (m) {
      var b = el('button', '', m === 'light' ? 'Light' : 'Dark');
      b.setAttribute('aria-pressed', String(m === draft.mode));
      b.setAttribute('data-control', 'half ' + m);
      b.addEventListener('click', function () { draft.mode = m; kit.redraw(); });
      modes.appendChild(b);
    });
    part(list, kit, 'Your theme', [modes, small(kit, null, 'Cancel', 'cancel', function () { draft = null; kit.redraw(); }), save]);

    var both = el('div', 'v-edit'), rows = el('div', 'v-rows'), seen = el('div');
    var show = function () { seen.textContent = ''; seen.appendChild(mini(el, c)); };
    var name = el('input');
    name.type = 'text';
    name.maxLength = 40;
    name.value = draft.name;
    name.setAttribute('aria-label', 'Name');
    name.setAttribute('data-control', 'name');
    name.addEventListener('input', function () { draft.name = name.value; });
    line(rows, kit, 'Name', '', [name]);
    COLOURS.forEach(function (k) {
      var hex = el('input', 'v-hex'), well = el('input');
      hex.type = 'text';
      well.type = 'color';
      hex.maxLength = 7;
      hex.value = well.value = c[k[0]];
      hex.setAttribute('aria-label', k[1] + ' as text');
      well.setAttribute('aria-label', k[1]);
      hex.setAttribute('data-control', 'hex ' + k[0]);
      well.setAttribute('data-control', 'colour ' + k[0]);
      well.addEventListener('input', function () { c[k[0]] = hex.value = well.value; show(); });
      hex.addEventListener('input', function () { if (/^#[0-9a-f]{6}$/i.test(hex.value)) { c[k[0]] = well.value = hex.value.toLowerCase(); show(); } });
      hex.addEventListener('blur', function () { hex.value = c[k[0]]; });
      line(rows, kit, k[1], '', [hex, well]);
    });
    show();
    both.appendChild(rows);
    both.appendChild(seen);
    list.appendChild(both);
  }

  function page(list, plugin, themes, kit) {
    var el = kit.el, now = {}, wait = kit.wait;
    plugin.settings.forEach(function (s) { now[s.key] = wait && wait.key === s.key ? wait.value : s.value; });
    var can = window.__VenclaveThemes ? window.__VenclaveThemes.facts() : {};
    var good = function (id) { return themes.filter(function (t) { return t.id === id && !t.error; })[0]; };
    var used = function (m) { return good(now[m]) || good('claude'); };
    var set = function (key, value) { if (value !== now[key]) kit.send({ type: 'setting', name: plugin.name, key: key, value: value }, 'Saving'); };
    // One at a time; the next is chosen when the last one is on.
    var resting = function (c, name) { c.setAttribute('data-control', name); c.disabled = !!wait; return c; };

    part(list, kit, 'Color scheme');
    var modes = el('div', 'v-modes'), at = mode();
    [['auto', 'System'], ['light', 'Light'], ['dark', 'Dark']].forEach(function (m) {
      var b = el('button', 'v-mode'), two = el('span', 'v-two');
      if (m[0] !== 'dark') two.appendChild(mini(el, used('light').light));
      if (m[0] !== 'light') two.appendChild(mini(el, used('dark').dark));
      b.appendChild(two);
      b.appendChild(el('span', '', m[1]));
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(m[0] === at));
      b.setAttribute('data-control', 'mode ' + m[0]);
      b.addEventListener('click', function () { setMode(m[0]); kit.redraw(); });
      modes.appendChild(b);
    });
    list.appendChild(modes);

    var add = small(kit, 'plus', 'Add theme', 'add', function () { kit.push({ type: 'themes' }); });
    add.title = 'Opens the folder for theme files';
    part(list, kit, 'Themes', [small(kit, 'pen', 'Create theme', 'create', function () {
      draft = copyOf(used(document.documentElement.dataset.mode === 'light' ? 'light' : 'dark'), 'My theme');
      draft.id = null;
      kit.redraw();
    }), add]);
    var grid = el('div', 'v-grid'), more = [];
    var light = used('light').id, dark = used('dark').id;
    function drawCard(grid, t, delay) {
      var card = el('div', 'v-theme');
      card.setAttribute('data-theme-id', t.id);
      if (delay !== undefined) card.style.setProperty('--v-delay', Math.min(delay * 8, 64) + 'ms');
      if (t.error) {
        card.appendChild(el('div', 'v-name', t.name));
        card.appendChild(el('div', 'v-state v-bad', t.error));
        grid.appendChild(card);
        return;
      }
      var balls = el('div', 'v-balls');
      ['light', 'dark'].forEach(function (m) {
        var on = (m === 'light' ? light : dark) === t.id;
        var ball = resting(el('button', 'v-ball'), m + ' ' + t.id);
        ball.style.background = paint(t[m]);
        ball.title = t.name + ' in ' + m + ' mode';
        ball.setAttribute('role', 'radio');
        ball.setAttribute('aria-checked', String(on));
        ball.setAttribute('aria-label', ball.title);
        if (on) {
          var badge = el('span', 'v-badge');
          badge.appendChild(kit.icon(m === 'light' ? 'sun' : 'moon', 12));
          ball.appendChild(badge);
        }
        ball.addEventListener('click', function () { set(m, t.id); });
        balls.appendChild(ball);
      });
      card.appendChild(balls);
      var under = el('div', 'v-under');
      under.appendChild(el('div', 'v-name', t.name));
      var change = kit.iconButton(t.own ? 'pen' : 'copy', (t.own ? 'Change ' : 'Make your own from ') + t.name, function () {
        draft = copyOf(t, t.own ? t.name : t.name.slice(0, 35) + ' copy');
        if (!t.own) draft.id = null;
        kit.redraw();
      });
      change.setAttribute('data-control', 'change ' + t.id);
      under.appendChild(change);
      card.appendChild(under);
      grid.appendChild(card);
    }
    themes.forEach(function (t) {
      if (t.more && t.id !== light && t.id !== dark) more.push(t);
      else drawCard(grid, t);
    });
    list.appendChild(grid);
    if (more.length) {
      var fold = el('div'), extra = el('div', 'v-grid');
      fold.id = 'venclave-more-themes';
      fold.appendChild(extra);
      var button = small(kit, null, '', 'more-themes', function () {
        moreOpen = !moreOpen;
        showMore(moreOpen);
      });
      button.classList.add('v-more-button');
      button.setAttribute('aria-controls', fold.id);
      function showMore(animate) {
        if (moreOpen && !extra.firstChild) more.forEach(function (t, i) { drawCard(extra, t, i); });
        fold.hidden = !moreOpen;
        extra.classList.toggle('v-more-in', animate);
        button.setAttribute('aria-expanded', String(moreOpen));
        button.textContent = moreOpen ? 'Fewer themes' : 'More themes (' + more.length + ')';
      }
      showMore(false);
      list.appendChild(button);
      list.appendChild(fold);
    }

    function slider(key, label, min, max) {
      var shown = el('output', ''), range = resting(el('input'), key);
      range.type = 'range';
      range.min = min; range.max = max; range.step = 5;
      range.value = now[key];
      range.setAttribute('aria-label', label);
      // The coloured part ends under the middle of the knob.
      var follow = function () {
        shown.textContent = range.value + '%';
        range.style.setProperty('--v-at', 'calc(8px + ' + (range.value - min) / (max - min) + ' * (100% - 16px))');
      };
      follow();
      range.addEventListener('input', follow);
      range.addEventListener('change', function () { set(key, Number(range.value)); });
      return [shown, range];
    }
    function pick(key, label, options, short) {
      var box = el('div', 'v-pick' + (short ? ' v-short' : '')), s = resting(el('select'), key);
      s.setAttribute('aria-label', label);
      options.forEach(function (o) { var item = el('option', '', o[1]); item.value = o[0]; s.appendChild(item); });
      s.value = now[key];
      s.addEventListener('change', function () { set(key, s.value); });
      box.appendChild(s);
      return box;
    }
    function fonts(key) {
      var all = kit.fonts.filter(function (f) { return f.name[0] !== '@' && (key === 'font' || f.fixed); }).map(function (f) { return f.name; });
      if (now[key] && all.indexOf(now[key]) < 0) all.push(now[key]);
      return [['', 'Default']].concat(all.map(function (n) { return [n, n]; }));
    }
    function sizes(key) {
      var own = can[key], out = [['', 'Default']];
      for (var n = own - 4; n <= own + 6; n++) if (n !== own && n >= 9) out.push([n + 'px', n + ' px']);
      if (now[key] && !out.some(function (o) { return o[0] === now[key]; })) out.push([now[key], now[key]]);
      return out;
    }

    function toggle(key, name) {
      var b = resting(el('button', 'v-switch'), key);
      b.setAttribute('role', 'switch');
      b.setAttribute('aria-checked', String(!!now[key]));
      b.setAttribute('aria-label', name);
      b.addEventListener('click', function () { set(key, !now[key]); });
      return b;
    }

    part(list, kit, 'Interface');
    var look = el('div', 'v-rows');
    line(look, kit, 'Contrast', 'How far text stands out from the background.', slider('contrast', 'Contrast', 50, 150));
    if (can.glass) line(look, kit, 'Glass opacity', 'Lower values let the page shine through menus.', slider('glass', 'Glass opacity', 40, 100));
    if (can.widths && can.widths.length) {
      var widths = [['', 'Default']].concat(can.widths.map(function (w) { return [w, w.replace('px', ' px')]; }), [['100%', 'Full width']]);
      if (now.width && !widths.some(function (w) { return w[0] === now.width; })) widths.push([now.width, now.width]);
      line(look, kit, 'Chat width', 'How wide messages can grow on large screens.', [pick('width', 'Chat width', widths)]);
    }
    line(look, kit, 'Show who answers', 'A picture and a name beside each answer, like in a group chat.', [toggle('faces', 'Show who answers')]);
    list.appendChild(look);

    part(list, kit, 'Typography');
    var type = el('div', 'v-rows');
    var family = function (key, kind, last) { return (now[key] ? '"' + now[key].replace(/["\\]/g, '') + '",' : '') + (can[kind] ? 'var(' + can[kind] + ',' + last + ')' : last); };
    line(type, kit, 'Interface font', 'Everything outside code. The size is for messages.', (can.sans ? [pick('font', 'Interface font', fonts('font'))] : []).concat(can.size ? [pick('size', 'Text size', sizes('size'), true)] : []));
    var words = coloured(el, 'v-try', [['Use ', 'c-pink|frontend-design', ' to fix the flaky test in ', 'c-blue|surface.test.ts', ' and align the header with ', 'c-blue|SettingsPanels.tsx', ' before shipping.']]);
    words.style.fontFamily = family('font', 'sans', 'system-ui');
    words.style.fontSize = now.size || (can.size || 15) + 'px';
    type.appendChild(words);

    line(type, kit, 'Code font', 'Code blocks and diffs.', (can.mono ? [pick('mono', 'Code font', fonts('mono'))] : []).concat(can.monoSize ? [pick('monoSize', 'Code size', sizes('monoSize'), true)] : []));
    var code = coloured(el, 'v-try v-code' + (now.wrap ? ' v-wrap' : ''), [
      ['src/formatUser.ts', 'c-red|-1', 'c-green|+1'],
      ['c-dim|1  ', 'c-pink|export function ', 'c-blue|formatUser', '(user: ', 'c-gold|User', ') {'],
      { cls: 'v-gone', parts: ['c-red|2  ', 'c-pink|  return ', 'user.name.', 'c-blue|toUpperCase', '();'] },
      { cls: 'v-new', parts: ['c-green|2  ', 'c-pink|  return ', 'c-green|`${user.name} <${user.email}>`', ';', 'c-dim| // 0O 1lI, and a comment long enough to show where a line ends when it does not wrap around'] },
      ['c-dim|3  ', '}'],
    ]);
    var term = coloured(el, 'v-try v-term', [
      ['c-green|→ ', 'c-blue|venclave ', 'git:(', 'c-red|main', ') npm run dev'],
      [' '],
      ['c-green|  READY ', 'in 1.24s   ', 'c-blue|http://127.0.0.1:5173/'],
      ['c-green|  ✓ 85 passed   ', 'c-gold|△ 2 warnings   ', 'c-red|✗ 0 failed'],
    ]);
    [code, term].forEach(function (d) {
      d.style.fontFamily = family('mono', 'mono', 'monospace');
      d.style.fontSize = now.monoSize || (can.monoSize || 13) + 'px';
      type.appendChild(d);
    });

    line(type, kit, 'Word wrap', 'Wrap long lines in code blocks.', [toggle('wrap', 'Word wrap')]);
    list.appendChild(type);
  }

  return { css: CSS, fill: fill, reset: function () { draft = null; moreOpen = false; } };
})();
