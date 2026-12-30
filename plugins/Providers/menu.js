// The model menu: the most used models, then a row for each provider, then Claude's own Effort.
// A provider's row opens Claude's one submenu, "More models", with a panel in it: a line for each family, a chip for each
// version. A chip presses Claude's own row for that model, which is there but not seen, so picking stays Claude's.
function modelMenu(providers) {
  var MENU = '[role="menu"][data-cds="ModelSelector"]', open = [];
  var sheet = document.createElement('style');
  sheet.textContent = [
    '.ven-models .cds-menu-scroller{display:flex;flex-direction:column;position:relative}',
    '.ven-models .cds-menu-scroller>*{flex:none}',
    '.ven-models .ven-list{order:1}',
    '.ven-models .cds-menu-scroller>[role="separator"]{order:2}',
    '.ven-models .cds-menu-scroller>[role="separator"]~[role="separator"]{display:none}',
    '.ven-models .cds-menu-scroller>[role="menuitem"]{order:3}',
    // Claude's own row is there for its submenu and the keys, but not to be seen.
    '.ven-models .ven-more{position:absolute;left:0;right:0;top:0;opacity:0;pointer-events:none}',
    '.ven-list [role="menuitem"]{cursor:default}',
    '.ven-list [data-off]{opacity:.45}',
    '.ven-now{font-size:12px;margin-inline-start:auto;white-space:nowrap}',
    '.ven-mark{flex:none;width:20px;height:20px;display:grid;place-items:center;background:var(--tone);color:' + inkOn('var(--tone)') + ';border-radius:6px;font:600 12px system-ui}',
    '.ven-mark i{width:14px;height:14px;background:currentColor;mask:var(--symbol) center/contain no-repeat}',
    '.ven-list [data-provider]{gap:8px}.ven-list [data-linked]{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--tone) 38%,transparent)}',
    '.ven-has-panel{max-width:none!important}.ven-has-panel [role="group"]{display:none!important}',
    '.ven-panel{box-sizing:content-box;position:relative;padding:8px;display:grid;grid-template-columns:auto 1fr;align-items:center;gap:4px 12px;min-width:276px;border-radius:12px;background:linear-gradient(to var(--away,right),color-mix(in srgb,var(--tone) 9%,transparent),transparent 76%)}',
    '.ven-family{padding-left:4px;font-weight:500;white-space:nowrap}',
    '.ven-chips{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(48px,auto);justify-content:start;gap:4px}',
    '.ven-chip{box-sizing:border-box;height:32px;padding:0 4px;border-radius:8px;display:flex;align-items:center;justify-content:center;gap:4px;font-variant-numeric:tabular-nums;white-space:nowrap;cursor:default}',
    '.ven-chip:first-child{font-weight:600}',
    '.ven-chip[aria-checked="true"]{font-weight:600;background:color-mix(in srgb,var(--cds-fill-accent) 14%,transparent);box-shadow:inset 0 0 0 1px var(--cds-fill-accent)}',
    '.ven-chip[aria-checked="true"]:after{content:"✓";font-size:12px}',
    '.ven-chip.ven-glide{background:color-mix(in srgb,currentColor 9%,transparent)}',
    '.ven-wide{grid-column:1/-1}.ven-wide .ven-chip{justify-content:flex-start;padding:0 8px;width:100%}',
    '.ven-tag{font-size:11px;line-height:16px;padding:0 4px;border-radius:4px;font-weight:500;background:color-mix(in srgb,var(--cds-fill-accent) 12%,transparent)}',
    '.ven-title{grid-column:1/-1;display:flex;align-items:center;gap:8px;padding:0 4px 8px;font-size:12px;line-height:20px;white-space:nowrap;font-weight:600}',
    '.ven-title span:not(.ven-mark){overflow:hidden;text-overflow:ellipsis;max-width:156px}.ven-note{margin-left:auto;font-weight:400}',
    '.ven-reads{margin-left:auto;white-space:nowrap;font:400 12px/20px system-ui}.ven-title .ven-reads{width:0;flex:1;text-align:right}',
    '.ven-reads[data-warn]{font-weight:600;text-decoration:underline dotted var(--cds-fill-accent);text-underline-offset:3px}',
    '.ven-hidden{display:none!important}.ven-models [data-model-id]{white-space:nowrap}',
  ].join('\n');
  document.head.appendChild(sheet);

  var el = function (name, text) { var e = document.createElement('div'); e.className = name; if (text) e.textContent = text; return e; };
  var providerOf = function (m) { return m.venProvider || 'Anthropic'; };
  function popupOf(trigger) { var id = trigger.getAttribute('aria-expanded') === 'true' && trigger.getAttribute('aria-controls'); return id ? document.getElementById(id) : null; }

  // "GPT-6.2 Sol" is Sol 6.2, "Opus 4.5" is Opus 4.5, "DeepSeek V4.1 Flash" is Flash V4.1. Newest first.
  function families(models) {
    var all = new Map();
    models.forEach(function (m) {
      var label = m.venLabel || m.name;
      var found = m.venOwn ? null : /V?\d+(\.\d+)?/.exec(label), version = found ? found[0] : '';
      var family = label.replace(version, '').replace(m.venOwn || m.venNative ? '' : m.venProvider || '', '').replace(/GPT-?/, '').trim() || label;
      if (!all.has(family)) all.set(family, []);
      all.get(family).push({ model: m, version: version, number: parseFloat(version.replace('V', '')) || 0 });
    });
    all.forEach(function (list) { list.sort(function (a, b) { return b.number - a.number; }); });
    return all;
  }

  function dress(menu, api, button) {
    var config = api.models(), scroller = menu.querySelector('.cds-menu-scroller');
    var subs = scroller && scroller.querySelectorAll(':scope>[role="menuitem"][aria-haspopup="menu"]');
    if (!subs || !subs.length || menu.classList.contains('ven-models')) return;
    // Laid out in another way than the one this knows: then it stays Claude's.
    if (!config.some(function (m) { return m.section === 'overflow'; })) return;
    if (config.some(function (m) { return m.section === 'overflow' && menu.querySelector('[data-model-id="' + CSS.escape(m.id) + '"]'); })) return;
    var more = subs[subs.length - 1], line = scroller.querySelector(':scope>[role="separator"]'), rows = [], at = -1, glides = [], panel = null, inPanel = false;
    var using = function () { return config.filter(function (m) { return button.textContent.indexOf(m.name) === 0; }).sort(function (a, b) { return b.name.length - a.name.length; })[0]; };
    var picked = using();
    var of = function (p) { return config.filter(function (m) { return providerOf(m) === p && !(m.section === 'deprecated' && !m.venWaits); }); };

    // What a switch to the marked model reads. The pane of the menu's button says which chat it is, and can
    // get another one while the menu is open. A new chat has nothing to read, and no line.
    var pane = button.closest('[data-session-id]'), chat = null, asked = null, marked = null;
    var here = function () { var id = button.isConnected && pane && pane.getAttribute('data-session-id'); return id && id !== 'new' ? id : null; };
    var reads = el('ven-reads'), restore = function () {};
    reads.setAttribute('aria-hidden', 'true');
    function describe(target, line, chip) {
      var old = target.getAttribute('aria-description');
      target.setAttribute('aria-description', line.text);
      var host = chip ? panel.querySelector('.ven-title') : target;
      var hide = chip ? host.querySelector('.ven-note') : Array.from(host.children).find(function (c) { return /^[1-9]$/.test(c.textContent.trim()); });
      if (hide) hide.classList.add('ven-hidden');
      restore = function () {
        restore = function () {};
        reads.remove();
        if (hide) hide.classList.remove('ven-hidden');
        if (old === null) target.removeAttribute('aria-description'); else target.setAttribute('aria-description', old);
      };
      reads.toggleAttribute('data-warn', line.warn);
      reads.textContent = line.text;
      host.appendChild(reads);
      if (!chip || reads.scrollWidth > reads.clientWidth) reads.textContent = line.warn ? 'too big' : 'reads ' + line.text.split(' ')[line.text.startsWith('Reads up') ? 3 : 2];
    }
    var say = function (m) {
      restore();
      // Closed, though still on its way out, when it can open again. Or undone, and only a late answer comes by.
      if (button.getAttribute('aria-expanded') !== 'true' || !menu.classList.contains('ven-models')) return;
      marked = m;
      var id = here(), used = using(), other = id !== asked;
      if (other) { asked = id; chat = null; }
      if (!id) return;
      if (other) api.chat(id, function (c) { if (asked === id) chat = c; say(marked); });
      var claude = !!m && (m.venNative || providerOf(m) === 'Anthropic'), inUse = !!m && !!used && used.id === m.id;
      if (claude && !inUse && !api.rooms[m.venNative || m.id]) api.want([m.venNative || m.id]);
      var line = m && switchLine(chat, { id: m.id, room: claude ? api.rooms[m.venNative || m.id] : m.venRoom, claude: claude, inUse: inUse }, Date.now());
      if (line) {
        var chip = chipOn(), target = chip && chip.venModel === m ? chip : scroller.querySelector('[data-model-id][data-highlighted]');
        if (target) describe(target, line, target === chip);
      }
      if (other) api.want(of('Anthropic').map(function (m) { return m.id; }));   // after the marked one, which goes first
    };
    var mark = function () {
      var row = scroller.querySelector('[data-model-id][data-highlighted]'), chip = chipOn();
      say(row ? config.find(function (m) { return m.id === row.getAttribute('data-model-id'); }) : chip && chip.venModel);
    };
    var marks = new MutationObserver(mark);

    // An open chat's switch to one of ours goes to the app itself: Claude's open menu can be without a row for it.
    // Else Claude's row for the model is pressed, in the menu itself or in its submenu. One that had to wait outside comes in first.
    function pick(m) {
      var id = here();
      if (id && m.venProvider) {
        if (button.getAttribute('aria-expanded') !== 'true') return;
        button.click();
        if (m.id !== (using() || {}).id) api.pick(id, m.id);
        return;
      }
      var press = function () { var r = document.querySelector('[role^="menuitem"][data-model-id="' + CSS.escape(m.id) + '"]'); if (r) r.click(); return !!r; };
      if (press() || !api.bring(m.id)) return;
      var end = Date.now() + 2000, wait = function () { if (menu.isConnected && !press() && Date.now() < end) requestAnimationFrame(wait); };
      requestAnimationFrame(wait);
    }

    function fill(p) {
      var name = document.createElement('span'), note = document.createElement('span'), title = el('ven-title'), first = null;
      var tell = function (m) { if (m.venNative) { name.textContent = p; return; } name.textContent = p === 'Local' ? 'On this PC' : m.name; note.textContent = m.venNote || (m.id === (picked && picked.id) ? 'in use' : ''); };
      var row = rows[at];
      panel.style.setProperty('--tone', row.style.getPropertyValue('--tone'));
      note.className = 'ven-note';
      title.append(row.firstElementChild.cloneNode(true), name, note);
      panel.replaceChildren(title);
      var models = of(p);
      if (models.some(function (m) { return m.venNative; })) {
        var byId = new Map(models.map(function (m) { return [m.venNative, m]; }));
        models = of('Anthropic').map(function (m) { return byId.get(m.id); }).filter(Boolean);
      }
      families(models).forEach(function (list, family) {
        var chips = el('ven-chips'), wide = !list[0].version || p === 'Local';
        if (wide) chips.classList.add('ven-wide'); else panel.appendChild(el('ven-family', family));
        list.forEach(function (v) {
          var chip = el('ven-chip', wide ? v.model.venLabel || v.model.name : v.version);
          chip.setAttribute('role', 'menuitemradio');
          chip.setAttribute('aria-label', v.model.venLabel || v.model.name);
          if (v.model.venNative) chip.setAttribute('data-account', '');
          chip.setAttribute('aria-checked', String(!!picked && picked.id === v.model.id));
          if (v.model.venTag) chip.appendChild(el('ven-tag', v.model.venTag));
          chip.venModel = v.model;
          chip.venTell = function () { tell(v.model); light(chip); };
          chip.addEventListener('pointerenter', function () { if (!inPanel) chip.venTell(); });
          chip.addEventListener('pointermove', function () { if (inPanel) { inPanel = false; chip.venTell(); } });
          chip.addEventListener('click', function (e) { e.stopPropagation(); pick(v.model); });
          if (!first || (picked && picked.id === v.model.id)) first = v.model;
          chips.appendChild(chip);
        });
        panel.appendChild(chips);
      });
      if (first) tell(first);
      panel.style.width = '';
      panel.style.width = panel.clientWidth - 16 + 'px';
      mark();
    }
    function light(chip) { panel.querySelectorAll('.ven-chip[data-highlighted]:not(.ven-glide)').forEach(function (c) { c.removeAttribute('data-highlighted'); }); if (chip) { chip.setAttribute('data-highlighted', ''); say(chip.venModel); } else mark(); }

    function anchor(popup) {
      var edge = Motion.anchor(popup, rows[at], menu);
      panel.style.setProperty('--away', edge === 'left' ? 'right' : 'left');
      rows.forEach(function (r, i) { r.toggleAttribute('data-linked', at === i); });
      return edge;
    }
    var show = function (n) {
      inPanel = false;
      rows.forEach(function (r, i) { r.toggleAttribute('data-highlighted', i === n); });
      if (n < 0 || n === at) { at = n; return; }
      at = n;
      var popup = popupOf(more);
      if (popup && panel) Motion.change(popup, function () { fill(rows[n].dataset.provider); anchor(popup); });
    };
    var enter = function (n) { show(n); if (more.getAttribute('aria-expanded') !== 'true') more.click(); };

    // Both of Claude's submenus, also Effort, open beside their row.
    var opened = function (trigger, tries) {
      var popup = popupOf(trigger), inside = popup && popup.querySelector('.cds-menu-scroller');
      if (!inside) { if (tries && trigger.getAttribute('aria-expanded') === 'true') requestAnimationFrame(function () { opened(trigger, tries - 1); }); return; }
      if (trigger === more) {
        if (at < 0) show(0);
        popup.classList.add('ven-has-panel');
        // Claude can use a popup that was still closing again.
        var old = inside.querySelector('.ven-panel');
        if (old) old.remove();
        panel = el('ven-panel');
        inside.appendChild(panel);
        fill(rows[at].dataset.provider);
        glides.push(Motion.glide(panel, '.ven-chip:not(.ven-glide)', true));
      } else {
        rows.forEach(function (r) { r.removeAttribute('data-highlighted'); });
        if (!inside.classList.contains('ven-glides')) glides.push(Motion.glide(inside, '[role^="menuitem"]'));
      }
      Motion.popup(popup, trigger === more ? anchor(popup) : Motion.anchor(popup, trigger, menu));
    };
    var state = new MutationObserver(function (all) {
      all.forEach(function (c) {
        if (c.target.getAttribute('aria-expanded') === 'true') opened(c.target, 30);
        else if (c.target === more) { rows.forEach(function (r) { r.removeAttribute('data-linked'); }); panel = null; inPanel = false; mark(); }
      });
    });
    if (more.getAttribute('aria-expanded') === 'true') requestAnimationFrame(function () { opened(more, 30); });

    var list = el('ven-list');
    list.setAttribute('role', 'none');
    if (line) list.appendChild(line.cloneNode(true));
    providers.forEach(function (provider) {
      var p = provider.name, any = of(p).length, row = el(more.className), name = document.createElement('span'), now = document.createElement('span');
      if (!any && !provider.local) return;
      row.setAttribute('role', 'menuitem');
      row.dataset.provider = p;
      name.className = 'min-w-0 flex-1 truncate';
      name.textContent = p;
      now.className = 'ven-now';
      now.textContent = !any ? 'not running' : picked && picked.section !== 'main' && providerOf(picked) === p ? picked.venLabel || picked.name.replace(p + ' ', '') : '';
      var markIcon = document.createElement('span'), symbol = document.createElement('i');
      markIcon.className = 'ven-mark'; markIcon.setAttribute('aria-hidden', 'true');
      row.style.setProperty('--tone', provider.logo ? 'color-mix(in oklab,var(--cds-fill-accent) 30%,' + (provider.logo.includes('deepseek') || p === 'DeepSeek' ? 'royalblue' : 'teal') + ')' : 'var(--cds-fill-accent)');
      function paint(url) { symbol.style.setProperty('--symbol', url); markIcon.replaceChildren(symbol); }
      if (provider.logo) paint('url("' + provider.logo + '")');
      else {
        markIcon.textContent = provider.local ? '⌂' : p.charAt(0);
        if (p === 'Anthropic' || of(p).some(function (m) { return m.venNative; })) claudeLogo().then(function (d) { if (d) paint(logoOf(d)); });
      }
      row.append(markIcon, name, now);
      if (any) {
        row.setAttribute('aria-haspopup', 'menu');
        if (more.lastElementChild) row.appendChild(more.lastElementChild.cloneNode(true));
        row.addEventListener('click', function (e) { e.stopPropagation(); enter(rows.indexOf(row)); });
        rows.push(row);
      } else row.setAttribute('data-off', '');
      list.appendChild(row);
    });
    if (!rows.length) return;

    menu.classList.add('ven-models');
    Motion.popup(menu, menu.getAttribute('data-side') === 'bottom' ? 'top' : 'bottom');
    more.classList.add('ven-more');
    scroller.appendChild(list);
    subs.forEach(function (s) { state.observe(s, { attributes: true, attributeFilter: ['aria-expanded'] }); });
    var unaim = Motion.aim(rows, function () { return popupOf(more); }, function (row) { enter(rows.indexOf(row)); });
    glides.push(Motion.glide(scroller, '[role^="menuitem"]:not(.ven-more)'));

    var chipOn = function () { return panel && panel.querySelector('.ven-chip[data-highlighted]:not(.ven-glide)'); };
    if (pane) marks.observe(pane, { attributes: true, attributeFilter: ['data-session-id'] });
    marks.observe(button, { attributes: true, attributeFilter: ['aria-expanded'] });
    marks.observe(scroller, { subtree: true, attributes: true, attributeFilter: ['data-highlighted'] });
    mark();

    // With the keys Claude's one row stands for all of ours and keeps the focus. Right goes into the panel, where the arrows
    // go from chip to chip, and left comes out again.
    var goIn = function (tries) {
      if (panel && panel.isConnected) { inPanel = true; (panel.querySelector('.ven-chip[aria-checked="true"]') || panel.querySelector('.ven-chip')).venTell(); }
      else if (tries && menu.isConnected) requestAnimationFrame(function () { goIn(tries - 1); });
    };
    var keys = function (e) {
      if (!menu.isConnected || document.activeElement !== more) return;
      var step = { ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key], done = function () { e.preventDefault(); e.stopImmediatePropagation(); };
      var on = inPanel && chipOn();
      if (on) {
        if (e.key === 'Enter' || e.key === ' ') { done(); on.click(); return; }
        if (!step) return;
        done();
        var lines = Array.from(panel.querySelectorAll('.ven-chips')).map(function (l) { return Array.from(l.children); });
        var y = lines.findIndex(function (l) { return l.indexOf(on) >= 0; }), x = lines[y].indexOf(on) + step[0];
        if (x < 0) { inPanel = false; light(null); return; }
        y = (y + step[1] + lines.length) % lines.length;
        lines[y][Math.min(x, lines[y].length - 1)].venTell();
      } else if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') {
        done(); enter(Math.max(at, 0)); goIn(30);
      } else if (step && step[1]) {
        var next = at + step[1];
        if (next < 0 || next >= rows.length) return show(-1);
        done(); show(next);
      }
    };
    var focus = function () { if (more.matches(':focus-visible')) show(at < 0 ? 0 : at); };
    var other = function (e) { if (!list.contains(e.target) && e.target.closest('[role^="menuitem"]')) rows.forEach(function (r) { r.removeAttribute('data-highlighted'); }); };
    window.addEventListener('keydown', keys, true);
    more.addEventListener('focus', focus);
    scroller.addEventListener('pointerover', other);
    open.push({ menu: menu, undo: function () {
      window.removeEventListener('keydown', keys, true); more.removeEventListener('focus', focus); scroller.removeEventListener('pointerover', other);
      state.disconnect(); marks.disconnect(); restore(); unaim(); glides.forEach(function (g) { g.leave(); });
      menu.classList.remove('ven-models'); more.classList.remove('ven-more'); list.remove();
      if (panel) { panel.closest('.ven-has-panel').classList.remove('ven-has-panel'); panel.remove(); }
    } });
  }

  function tidy(all) { open = open.filter(function (o) { if (!all && o.menu.isConnected) return true; o.undo(); return false; }); }

  return {
    // `api.models()` is what the menu is made of, `api.bring(id)` gets one in that had to wait outside, `api.pick(chat, id)` switches an open chat, `api.chat(id, then)`
    // hears what is known of a chat's size, and again when there is a new one in `api.rooms`, which `api.want(ids)` asks for.
    // The button says when the menu opens. The menu itself follows within a few frames.
    watch: function (api) {
      var find = function (button, tries) {
        if (!button.isConnected || button.getAttribute('aria-expanded') !== 'true') return;   // the menu that is open now is another button's
        var menu = document.querySelector(MENU + '[data-open]');   // only one can be open
        if (menu) dress(menu, api, button);
        else if (tries) requestAnimationFrame(function () { find(button, tries - 1); });
      };
      var seen = new MutationObserver(function (changes) {
        changes.forEach(function (c) { if (c.target.matches('button[data-cds="ModelSelector"]')) { tidy(); if (c.target.getAttribute('aria-expanded') === 'true') find(c.target, 30); } });
      });
      seen.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['aria-expanded'] });
      // One that is open already, when this starts in the middle of it.
      var now = document.querySelector('button[data-cds="ModelSelector"][aria-expanded="true"]');
      if (now) find(now, 30);
      return function () { seen.disconnect(); };
    },
    leave: function () { tidy(true); sheet.remove(); },
  };
}
