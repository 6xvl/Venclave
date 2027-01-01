// The notices in Claude's page. Needs motion.js and mark.js, and SMALL, the windows without room for them.
//   __VenclaveNotices.show(list) draws exactly these, and its promise gives { id, button } for the next one that is
//   answered or over, or null when another drawing took its place. leave() takes everything out again
(function () {
  if (window.__VenclaveNotices) return;

  var MOODS = { note: 'nod', question: 'ask', problem: 'sad' };
  // Lucide icons (ISC licence).
  var ICONS = {
    note: ['M10.27 21a2 2 0 0 0 3.46 0', 'M3.26 15.33A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.67C19.41 13.96 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.41 5.96-2.74 7.33'],
    question: ['M8 8.5a4 4 0 0 1 7.77 1.33C15.77 12.5 12 13.5 12 15', 'M12 19.5h.01'],
    problem: ['m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3', 'M12 9v4', 'M12 17h.01'],
    close: ['M18 6 6 18', 'm6 6 12 12'],
  };
  // Colours are Claude's own theme values, so light, dark and the user's themes all follow. Not over the open panel.
  var CSS = `
    #venclave-notices{--n-text:var(--cds-text-primary,#ffffffed);--n-dim:var(--cds-text-secondary,#ffffff91);--n-line:var(--cds-border-line,#ffffff1f);--n-soft:var(--cds-fill-ghost-hover,#ffffff13);--n-accent:var(--cds-fill-accent,#257de0);--n-bad:var(--cds-text-danger,#f49090);position:fixed;top:46px;right:0;bottom:0;z-index:2147482999;box-sizing:border-box;width:424px;padding:10px 16px 48px 48px;display:flex;flex-direction:column;gap:10px;overflow:hidden auto;scrollbar-width:none;pointer-events:none;font:400 13px/1.45 var(--cds-font-sans,system-ui,"Segoe UI",sans-serif);color:var(--n-text)}
    #venclave-notices *{box-sizing:border-box}
    #venclave~#venclave-notices,#venclave-notices:has(~#venclave){display:none}
    @media ${SMALL}{#venclave-notices{display:none}}
    #venclave-notices .n-card{flex:none;width:360px;display:grid;grid-template-columns:34px minmax(0,1fr) 28px;column-gap:12px;align-items:start;padding:14px 12px 14px 14px;border-radius:14px;background:var(--cds-surface-popover,#303030);box-shadow:0 0 0 1px var(--n-line),0 12px 32px rgba(0,0,0,.24);outline:1px solid transparent;pointer-events:auto;-webkit-app-region:no-drag}
    #venclave-notices .n-card[data-type=problem]{box-shadow:0 0 0 1px color-mix(in srgb,var(--n-bad) 45%,transparent),0 12px 32px rgba(0,0,0,.24)}
    #venclave-notices .n-mark{width:34px;height:34px;display:grid;place-items:center}
    #venclave-notices .n-icon{border-radius:10px;background:var(--n-soft);color:var(--n-text)}
    #venclave-notices [data-type=question] .n-icon{background:color-mix(in srgb,var(--n-accent) 18%,transparent)}
    #venclave-notices [data-type=problem] .n-icon{background:color-mix(in srgb,var(--n-bad) 16%,transparent);color:var(--n-bad)}
    #venclave-notices .n-line{display:block;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
    #venclave-notices .n-from{display:flex;gap:4px;font-size:12px;line-height:16px;color:var(--n-dim)}
    #venclave-notices .n-from>*{flex:none}
    #venclave-notices .n-from bdi{flex:0 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #venclave-notices .n-from b{font-weight:600;color:var(--n-bad)}
    #venclave-notices .n-title{margin-top:1px;font-size:14px;line-height:20px;font-weight:600;overflow-wrap:anywhere}
    #venclave-notices .n-count{margin-inline-start:7px;padding:1px 6px;border-radius:6px;font-size:12px;font-weight:500;font-variant-numeric:tabular-nums;color:var(--n-dim);background:var(--n-soft)}
    #venclave-notices .n-count:empty{display:none}
    #venclave-notices .n-text{max-height:10.5lh;overflow-y:auto;scrollbar-width:thin;margin:4px 0 0;color:var(--n-dim);white-space:pre-line;overflow-wrap:anywhere}
    #venclave-notices .n-text:empty{display:none}
    #venclave-notices .n-buttons{grid-column:1/-1;display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin:12px 2px 0 0}
    #venclave-notices button{margin:0;border:0;font:inherit;color:inherit;cursor:pointer}
    #venclave-notices :is(button,.n-text):focus-visible{outline:2px solid var(--n-accent);outline-offset:2px}
    #venclave-notices .n-buttons button{min-height:32px;max-width:100%;padding:6px 14px;border-radius:8px;font-weight:500;background:var(--n-soft);overflow-wrap:anywhere}
    #venclave-notices .n-buttons button:last-child{background:var(--n-accent);color:var(--cds-on-accent,#fff)}
    #venclave-notices .n-buttons button:hover{filter:brightness(1.1)}
    #venclave-notices .n-close{width:28px;height:28px;margin:-4px 0 0;padding:0;display:grid;place-items:center;border-radius:8px;background:none;color:var(--n-dim)}
    #venclave-notices .n-close:hover{background:var(--n-soft);color:var(--n-text)}
    #venclave-notices .n-heard{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  `;

  var cards = [];     // { key, id, count, el, left, since, timer, answered, ... }, as they are on screen
  var said = [];      // answers the app hasn't fetched
  var give = null;    // the promise that waits for the next one
  var back = null;    // where the focus was before it came in here

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (tag === 'button') e.type = 'button';
    return e;
  }
  function icon(name, size) {
    var ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
    [['viewBox', '0 0 24 24'], ['width', size], ['height', size], ['class', 'n-line'], ['aria-hidden', 'true']].forEach(function (a) { svg.setAttribute(a[0], a[1]); });
    ICONS[name].forEach(function (d) { var p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); svg.appendChild(p); });
    return svg;
  }

  var style = el('style', '', CSS), box = el('div');
  box.id = 'venclave-notices';
  box.setAttribute('role', 'region');
  box.setAttribute('aria-label', 'Notices');
  // Screen readers only hear what comes into a region that was there before.
  var heard = { polite: el('div', 'n-heard'), assertive: el('div', 'n-heard') };
  Object.keys(heard).forEach(function (how) { heard[how].setAttribute('aria-live', how); box.appendChild(heard[how]); });

  function tell() { if (give && said.length) { give(said.shift()); give = null; } }
  function answer(c, button) {
    if (c.answered) return;
    c.answered = true;
    said.push({ id: c.id, button: button });
    tell();
  }

  function button(c, cls, label, says) {
    var b = el('button', cls, label);
    // Only the person answers, no script. The second click of a double one is on whatever has moved there.
    b.addEventListener('click', function (e) { if (e.isTrusted && (e.detail < 2 || c.type === 'note')) answer(c, says); });
    return b;
  }

  function who(n) { return (n.type === 'problem' ? 'Problem, ' : '') + (n.from ? n.from + ' plugin' : 'Venclave CC'); }

  function fill(c, n) {
    var e = c.el, inside = e.contains(document.activeElement);
    Object.assign(c, { id: n.id, type: n.type, answered: false, left: n.type === 'note' && !n.stays ? 4000 + 50 * (n.title + n.text).length : 0 });
    clearTimeout(c.timer);
    c.timer = 0;
    e.textContent = '';
    e.setAttribute('data-type', n.type);

    var mark = el('div', 'n-mark');
    if (n.from) { mark.classList.add('n-icon'); mark.appendChild(icon(n.type, 20)); }
    else { c.mark = c.mark || VenclaveMark.create(34, true); mark.appendChild(c.mark.el); }

    var body = el('div'), from = el('div', 'n-from'), title = el('div', 'n-title', n.title);
    if (n.type === 'problem') from.append(el('b', '', 'Problem'), el('span', '', '·'));
    from.appendChild(el('bdi', '', n.from || 'Venclave CC'));
    if (n.from) from.appendChild(el('span', '', 'plugin'));   // so none can pass for Venclave, whatever its name
    title.dir = 'auto';
    c.badge = el('span', 'n-count');
    title.appendChild(c.badge);
    var text = c.text = el('p', 'n-text', n.text);
    text.dir = 'auto';
    body.append(from, title, text);

    var close = button(c, 'n-close', null, 'closed');
    close.setAttribute('aria-label', 'Close: ' + n.title);
    close.appendChild(icon('close', 16));
    e.append(mark, body, close);
    if (n.buttons.length) {
      var row = el('div', 'n-buttons');
      n.buttons.forEach(function (b) { row.appendChild(button(c, '', b, b)); });
      e.appendChild(row);
    }
    e.setAttribute('aria-label', who(n) + ': ' + n.title);
    if (c.mark && !n.from) c.mark.play(n.mood || MOODS[n.type]);
    if (inside) giveBack();
    count(c, n);
    speak(c, n);
  }
  function count(c, n) {
    c.count = n.count;
    c.badge.textContent = n.count > 1 ? '×' + n.count : '';
  }
  function speak(c, n) {
    if (c.spoken) c.spoken.remove();
    var line = c.spoken = el('p', '', who(n) + ': ' + n.title + '. ' + n.text);
    setTimeout(function () { if (c.spoken === line) heard[n.type === 'problem' ? 'assertive' : 'polite'].appendChild(line); }, 100);
  }

  function add(n) {
    var c = { key: n.slot || n.id, el: el('div', 'n-card') };
    c.el.setAttribute('role', 'group');
    cards.push(c);
    fill(c, n);
    box.appendChild(c.el);
    Motion.enter(c.el, 'right');
  }

  function giveBack() { if (back && back.isConnected) back.focus({ preventScroll: true }); }

  // It fades where it was, while the others already move up.
  function remove(c, then) {
    var e = c.el, top = e.offsetTop;
    clearTimeout(c.timer);
    cards.splice(cards.indexOf(c), 1);
    if (c.spoken) c.spoken.remove();
    c.spoken = null;
    if (e.contains(document.activeElement)) giveBack();
    e.inert = true;
    e.style.cssText = 'position:absolute;top:' + top + 'px';
    var move = Motion.leave(e, 'right'), gone = function () { e.remove(); if (then) then(); };
    if (move) move.finished.then(gone, gone); else gone();
  }

  // The time of a note stands still while someone is on the notices, and while nobody can see them.
  function pace() {
    var held = document.hidden || !box.offsetHeight || box.matches(':hover') || box.contains(document.activeElement), now = performance.now();
    cards.forEach(function (c) {
      if (!c.left) return;
      if (held && c.timer) { clearTimeout(c.timer); c.timer = 0; c.left = Math.max(1000, c.left - (now - c.since)); }
      if (!held && !c.timer) { c.since = now; c.timer = setTimeout(function () { answer(c, 'closed'); }, c.left); }
    });
  }

  // A long text scrolls, and then the keyboard has to reach it too.
  function look() {
    cards.forEach(function (c) { if (c.text.scrollHeight > c.text.clientHeight) c.text.tabIndex = 0; else c.text.removeAttribute('tabindex'); });
    pace();
  }

  function show(list) {
    if (give) give(null);
    if (!box.isConnected) { document.head.appendChild(style); document.body.appendChild(box); }
    var before = cards.map(function (c) { return { c: c, top: c.el.getBoundingClientRect().top }; });
    cards.slice().forEach(function (c) { if (!list.some(function (n) { return (n.slot || n.id) === c.key; })) remove(c); });
    list.forEach(function (n) {
      var c = cards.find(function (x) { return x.key === (n.slot || n.id); });
      if (!c) add(n);
      else if (c.id !== n.id) Motion.change(c.el, function () { fill(c, n); });
      else count(c, n);
    });
    before.forEach(function (b) {
      var way = b.top - (box.getBoundingClientRect().top + b.c.el.offsetTop - box.scrollTop);
      if (cards.includes(b.c) && Math.abs(way) >= 1) Motion.play(b.c.el, 'slide', [{ translate: '0 ' + way + 'px' }, { translate: '0 0' }], Motion.TIME.short);
    });
    look();
    return new Promise(function (yes) { give = yes; tell(); });
  }

  // Escape would otherwise also reach Claude, where it can stop a running answer.
  function onKey(e) {
    var c = e.key === 'Escape' && e.isTrusted && !e.isComposing && cards.find(function (x) { return x.el.contains(document.activeElement); });
    if (!c) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    answer(c, 'closed');
  }
  function onFocus(e) { if (!box.contains(e.relatedTarget)) back = e.relatedTarget; pace(); }
  // The focus is still on its way when this is told.
  function later() { setTimeout(pace, 0); }

  box.addEventListener('mousedown', function (e) { if (e.target.closest('button')) e.preventDefault(); });   // the text field keeps the focus
  box.addEventListener('pointerenter', pace);
  box.addEventListener('pointerleave', later);
  box.addEventListener('focusin', onFocus);
  box.addEventListener('focusout', later);
  window.addEventListener('keydown', onKey, true);
  document.addEventListener('visibilitychange', pace);
  var size = new ResizeObserver(look);   // it has none under the panel and in a small window
  size.observe(box);

  function leave() {
    delete window.__VenclaveNotices;
    window.removeEventListener('keydown', onKey, true);
    document.removeEventListener('visibilitychange', pace);
    size.disconnect();
    if (give) give(null);
    give = null;
    var end = function () { if (!box.querySelector('.n-card')) { box.remove(); style.remove(); } };
    cards.slice().forEach(function (c) { remove(c, end); });
    end();
  }

  window.__VenclaveNotices = { show: show, leave: leave };
})();
