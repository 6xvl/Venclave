// The panel for @ and # in the message box. Claude's own list is there but not to be seen: it still has the keys and puts in
// what is picked. This shows its rows the way the model menu looks and moves, and a press goes to Claude's row.
function pingPanel(agents, senders) {
  var LIST = '[data-cds="MentionDropdown"]', ROW = '[role="option"]', WIDE = 440, TALL = 380, GAP = 8;
  var shown = null, watch = null, claude = '';

  var sheet = document.createElement('style');
  sheet.textContent = [
    '[data-ven-muted]{opacity:0!important;pointer-events:none!important}',
    '.ven-ping{position:fixed;z-index:120;box-sizing:border-box;padding:6px;border-radius:14px;overflow:hidden;font-size:14px;user-select:none;color:var(--cds-text-primary);'
      + 'background:var(--cds-surface-popover);box-shadow:0 0 0 1px color-mix(in srgb,currentColor 10%,transparent),0 10px 32px rgb(0 0 0/.35)}',
    '.ven-ping-list{position:relative;overflow-y:auto;scrollbar-width:none;overscroll-behavior:contain}',
    '.ven-ping ' + ROW + '{width:100%;cursor:default}',
    '.ven-ping ' + ROW + '[data-highlighted]:not(.ven-glide){background:none!important}',
    '.ven-ping ' + ROW + '>*{position:relative;z-index:1}',
    '.ven-ping .ven-glide{background:color-mix(in srgb,currentColor 10%,transparent)!important}',
    '.ven-ping-title{padding:4px 10px 6px;font-size:12px;line-height:16px;opacity:.65}',
    '.ven-face{flex:none;width:22px;height:22px;margin-inline-end:8px;border-radius:50%;display:grid;place-items:center;font:600 11px/1 system-ui;background:var(--ven-fill);color:' + inkOn('var(--ven-fill)') + ';--ven-fill:var(--cds-fill-brand,var(--cds-fill-accent))}',
    '.ven-face i{width:14px;height:14px;background:currentColor;mask:var(--ven-logo) center/contain no-repeat}',
  ].join('\n');
  document.head.appendChild(sheet);
  claudeLogo().then(function (path) { claude = path ? logoOf(path) : ''; });

  function el(name, text) { var e = document.createElement('div'); e.className = name; if (text) e.textContent = text; return e; }

  function face(agent) {
    var from = senders.find(function (s) { return s.name === agent.name; }), logo = agent.call === 'claude' ? claude : from && from.logo ? 'url("' + from.logo + '")' : '';
    var e = el('ven-face', logo ? '' : agent.name.charAt(0));
    if (logo) { e.style.setProperty('--ven-logo', logo); e.appendChild(document.createElement('i')); }
    return e;
  }

  // Which of ours a row is for, if it is one.
  function agentOf(row) { return agents.find(function (a) { return row.textContent === a.name + a.about; }); }

  // A row of Claude's as ours. Its ids stay with Claude's.
  function copy(row) {
    var ours = row.cloneNode(true), agent = agentOf(row);
    ours.removeAttribute('id');
    ours.querySelectorAll('[id]').forEach(function (e) { e.removeAttribute('id'); });
    ours.tabIndex = -1;
    if (agent) ours.prepend(face(agent));
    return ours;
  }

  function lit(e) { return e && e.hasAttribute('data-highlighted'); }

  function open(list) {
    var box = document.activeElement && document.activeElement.closest('.ProseMirror') || document.querySelector('.ProseMirror');
    var card = box && (box.closest('[data-cds="ChatComposer"]') || box), theirs = list.closest('.cds-root[data-cds-portal]'), root = theirs ? theirs.cloneNode(false) : el('');
    var panel = el('ven-ping'), rows = el('ven-ping-list');
    panel.setAttribute('aria-hidden', 'true');   // a screen reader has Claude's list
    panel.appendChild(rows);
    root.appendChild(panel);
    (document.getElementById('portal-root') || document.body).appendChild(root);
    var now = shown = { list: list, root: root, panel: panel, rows: rows, card: card || list, side: '', theirs: [], html: '', glide: null, seen: null };
    place(now);

    panel.addEventListener('pointermove', function (e) {
      var row = theirsOf(e.target);
      if (!row || lit(row)) return;
      ['pointerover', 'pointermove', 'mouseover', 'mousemove'].forEach(function (n) { row.dispatchEvent(new (/^p/.test(n) ? PointerEvent : MouseEvent)(n, { bubbles: true, clientX: e.clientX, clientY: e.clientY, movementX: 1, movementY: 1 })); });
    });

    now.seen = new MutationObserver(function () { fill(now); });
    now.seen.observe(list, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-highlighted', 'src'] });
    fill(now);
    Motion.enter(panel, now.side);
    now.glide = Motion.glide(rows, ROW);
    popupOf(list).setAttribute('data-ven-muted', '');   // last: only when ours is there
  }

  function popupOf(list) { return list.closest('[data-testid="mention-dropdown"]') || list; }

  // Over the message box, or under it when there is more room. The box can grow while this is open.
  function place(now) {
    var r = now.card.getBoundingClientRect(), above = r.top - 2 * GAP, below = innerHeight - r.bottom - 2 * GAP, up = above >= Math.min(TALL, below), at = now.panel.style;
    now.side = up ? 'bottom' : 'top';
    at.left = Math.max(GAP, r.left) + 'px';
    at.width = Math.min(WIDE, r.width, innerWidth - 2 * GAP) + 'px';
    at.bottom = up ? innerHeight - r.top + GAP + 'px' : 'auto';
    at.top = up ? 'auto' : r.bottom + GAP + 'px';
    now.rows.style.maxHeight = Math.min(TALL, up ? above : below) + 'px';
  }

  // Claude's row for the one of ours that was hit.
  function theirsOf(hit) {
    var row = hit.closest(ROW);
    return row && shown && shown.theirs[Array.from(shown.rows.querySelectorAll(ROW + ':not(.ven-glide)')).indexOf(row)];
  }

  // Heard before Claude does: it closes its list at a press outside of it. The message box keeps the focus.
  function press(e) {
    if (!shown || !(e.target instanceof Element) || !shown.panel.contains(e.target)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    var row = e.type === 'click' && theirsOf(e.target);
    if (row) row.click();
  }
  var PRESSES = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
  PRESSES.forEach(function (n) { window.addEventListener(n, press, true); });

  function fill(now) {
    var theirs = Array.from(now.list.querySelectorAll(ROW)), html = Array.from(now.list.children, function (e) { return e.textContent + '|' + e.querySelectorAll('svg,img').length; }).join('\n');
    now.theirs = theirs;
    if (html !== now.html) {
      var first = !now.html;
      now.html = html;
      var put = function () {
        place(now);
        var agent = theirs.some(agentOf), out = agent ? [el('ven-ping-title', 'Agents')] : [];
        Array.from(now.list.children).forEach(function (e) { out.push(e.matches(ROW) ? copy(e) : e.cloneNode(true)); });
        now.rows.replaceChildren.apply(now.rows, out);
      };
      if (first) put(); else Motion.change(now.panel, put);
      if (now.glide) now.glide.follow();
    }
    now.rows.querySelectorAll(ROW + ':not(.ven-glide)').forEach(function (row, i) {
      var on = lit(theirs[i]);
      if (on === lit(row)) return;
      row.toggleAttribute('data-highlighted', on);
      if (on) row.scrollIntoView({ block: 'nearest' });
    });
  }

  function close(now) {
    if (shown === now) shown = null;
    if (now.seen) now.seen.disconnect();
    if (now.glide) now.glide.leave();
    Motion.leave(now.panel, now.side);
    now.panel.style.pointerEvents = 'none';
    setTimeout(function () { now.root.remove(); }, Motion.TIME.quick);
  }

  // Without rows Claude's list has something else to say, like that it still looks. Then that is what shows.
  function look() {
    var list = document.querySelector(LIST), closing = list && list.closest('[data-closed],[data-ending-style]'), ready = list && !closing && list.querySelector(ROW);
    if (shown && (!ready || shown.list !== list)) close(shown);
    if (ready && !shown) {
      try { open(list); } catch (e) { if (shown) close(shown); console.error('Providers', e); }
    }
    if (list && !closing && !shown) popupOf(list).removeAttribute('data-ven-muted');
  }

  // Claude makes the place for its popups with the first one.
  function begin() {
    var place = document.getElementById('portal-root');
    watch.disconnect();
    if (place) watch.observe(place, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-closed', 'data-ending-style'] });
    else watch.observe(document.body, { childList: true });
    begun = !!place;
  }
  var begun = false;
  watch = new MutationObserver(function () { if (!begun) begin(); if (begun) look(); });
  begin();
  look();

  return { leave: function () {
    watch.disconnect();
    PRESSES.forEach(function (n) { window.removeEventListener(n, press, true); });
    if (shown) { popupOf(shown.list).removeAttribute('data-ven-muted'); close(shown); }
    sheet.remove();
  } };
}
