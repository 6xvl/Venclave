// Motion for scripts in Claude's page, the same everywhere in Ven. Everything starts from where a thing is at that moment, so
// a new move in the middle of an old one never jumps. Nothing moves for those who turned that off in Windows or Claude.
//   Motion.enter(e, 'left')          a thing appears, from the side it belongs to
//   Motion.leave(e, 'left')          it goes to that side; gives the move, or null when nothing moves
//   Motion.popup(e, 'left')          the same for one of Claude's popups, and out again when it closes
//   Motion.change(e, does, size)     `does` changes its size or place, and it goes there smoothly. `size` is the width and
//                                    height it had, for a thing that has changed already and keeps its place
//   Motion.glide(box, rows, free)    one highlight that slides between the rows of a list, or `free` in both directions
//   Motion.anchor(popup, row, menu)  puts a submenu beside its row and keeps it on the screen
//   Motion.aim(rows, popup, pick)    a row is picked by the pointer, but not on its way to the open submenu
var Motion = (function () {
  var TIME = { quick: 90, short: 140, long: 200 }, EASE = 'cubic-bezier(.2,0,0,1)', EDGE = 8;
  var running = new WeakMap(), popups = new WeakMap();

  function calm() { return document.hidden || matchMedia('(prefers-reduced-motion:reduce)').matches || !!document.querySelector('[data-reduce-motion="true"]'); }

  // One move for each element and `kind`; a new one takes over from the old.
  function play(e, kind, frames, ms) {
    var all = running.get(e) || {}, old = all[kind];
    if (old) old.cancel();
    if (calm()) return null;
    var move = all[kind] = e.animate(frames, { duration: ms, easing: EASE });
    running.set(e, all);
    return move;
  }

  function away(side) {
    var x = side === 'left' ? -6 : side === 'right' ? 6 : 0, y = side === 'top' ? -6 : side === 'bottom' ? 6 : 0;
    // `transform`, because `translate` is where a thing is anchored.
    return { opacity: 0, transform: 'translate(' + x + 'px,' + y + 'px) scale(.98)' };
  }
  // How it looks now if it is on its way in or out, or else `start`.
  function from(e, start) {
    var move = (running.get(e) || {}).enter;
    if (!move || move.playState === 'idle' || (move.playState === 'finished' && !move.venStays)) return start;
    var now = getComputedStyle(e);
    return { opacity: now.opacity, transform: now.transform };
  }

  function enter(e, side) { play(e, 'enter', [from(e, away(side)), { opacity: 1, transform: 'none' }], TIME.short); }

  function leave(e, side) {
    var move = play(e, 'enter', [from(e, { opacity: 1, transform: 'none' }), away(side)], TIME.quick);
    if (move) { move.venStays = true; move.effect.updateTiming({ fill: 'forwards' }); }
    return move;
  }

  // Claude's popups say when they close, and stay in the page until what moves on them is done.
  function popup(e, side) {
    var shut = false, known = popups.has(e);
    popups.set(e, side);
    enter(e, side);
    if (known) return;
    new MutationObserver(function () {
      var now = e.hasAttribute('data-closed') || e.hasAttribute('data-ending-style');
      if (now === shut) return;
      shut = now;
      if (shut) leave(e, popups.get(e)); else enter(e, popups.get(e));
    }).observe(e, { attributes: true, attributeFilter: ['data-closed', 'data-ending-style', 'data-open'] });
  }

  function change(e, does, size) {
    var was = size || e.getBoundingClientRect();
    var all = running.get(e);
    if (all && all.change) all.change.cancel();
    does();
    var to = e.getBoundingClientRect(), x = size ? 0 : was.left - to.left, y = size ? 0 : was.top - to.top;
    if (Math.abs(x) + Math.abs(y) + Math.abs(was.width - to.width) + Math.abs(was.height - to.height) < 1) return;
    var at = getComputedStyle(e).translate.split(' ').map(parseFloat), tx = at[0] || 0, ty = at[1] || 0;
    var frame = function (r, dx, dy) { return { translate: tx + dx + 'px ' + (ty + dy) + 'px', width: r.width + 'px', height: r.height + 'px', overflow: 'hidden' }; };
    // Smaller than its list for a moment, it would show a scrollbar.
    var move = play(e, 'change', [frame(was, x, y), frame(to, 0, 0)], TIME.short);
    if (!move) return;
    e.classList.add('ven-moving');
    var done = function () { if (running.get(e).change === move) e.classList.remove('ven-moving'); };
    move.finished.then(done, done);
  }

  // `row` is any row of the list: the highlight takes its look from there. Gives back how to end it.
  function glide(box, rows, free) {
    var bar = null, at = null;
    function follow() {
      // While someone types, Claude fills or outlines the row in the accent colour. Of its three looks this takes the plain one.
      box.querySelectorAll('[data-cds-list-focus]:not([data-cds-list-focus="plain"])').forEach(function (r) { r.setAttribute('data-cds-list-focus', 'plain'); });
      var row = Array.from(box.querySelectorAll(rows)).reverse().find(function (r) { return r.hasAttribute('data-highlighted') && r.offsetHeight; });
      if (!row) { if (bar) { bar.style.opacity = 0; at = null; } return; }
      if (!bar || !bar.isConnected) {
        at = null;
        bar = document.createElement('div');
        bar.className = row.className + ' ven-glide';
        bar.setAttribute('data-highlighted', '');
        bar.setAttribute('aria-hidden', 'true');
        box.appendChild(bar);
      }
      // By the layout, not by what is on the screen: that is wrong while the box still grows. The sides follow the box.
      var next = { y: 0, h: row.offsetHeight }, x = 0;
      for (var e = row; e && e !== box; e = e.offsetParent) { next.y += e.offsetTop; x += e.offsetLeft; }
      next.x = x; next.w = row.offsetWidth;
      if (at && next.y === at.y && next.h === at.h && (!free || (next.x === at.x && next.w === at.w))) return;
      var place = function (l, t, w, h) { return free ? { transform: 'translate(' + l + 'px,' + t + 'px)', width: w + 'px', height: h + 'px' } : { transform: 'translateY(' + t + 'px)', height: h + 'px' }; };
      var was = at && new DOMMatrix(getComputedStyle(bar).transform), size = at && [bar.offsetWidth, bar.offsetHeight], to = place(next.x, next.y, next.w, next.h);
      bar.style.cssText = free ? 'left:0;right:auto' : 'width:auto;left:' + x + 'px;right:' + x + 'px';
      Object.assign(bar.style, to, { opacity: 1 });
      if (at) play(bar, 'glide', [place(was.m41, was.m42, size[0], size[1]), to], TIME.quick);
      at = next;
    }
    var seen = new MutationObserver(follow);
    box.classList.add('ven-glides');
    seen.observe(box, { subtree: true, attributes: true, attributeFilter: ['data-highlighted', 'data-cds-list-focus'] });
    follow();
    return { follow: function () { at = null; follow(); }, leave: function () { seen.disconnect(); box.classList.remove('ven-glides'); if (bar) bar.remove(); } };
  }

  // Beside the menu, its first line level with the row, and higher when it would end below the menu. Claude places
  // submenus by the height they have, so they would jump with every change; the class takes that over.
  function anchor(popup, row, menu) {
    var holder = popup.parentElement, r = row.getBoundingClientRect(), m = menu.getBoundingClientRect();
    holder.classList.add('ven-anchored');
    var w = popup.offsetWidth, h = popup.offsetHeight, first = popup.querySelector('[role^="menuitem"]');
    var pad = first ? (popup.firstElementChild ? parseFloat(getComputedStyle(popup.firstElementChild).paddingTop) || 0 : 0) + (parseFloat(getComputedStyle(popup).paddingTop) || 0) : 0;
    var right = m.right + 4 + w <= innerWidth - EDGE;
    var x = right ? m.right + 4 : Math.max(EDGE, m.left - 4 - w);
    var y = Math.max(EDGE, Math.min(r.top - pad, Math.min(innerHeight - EDGE, Math.max(m.bottom, r.top - pad + 1)) - h));
    popup.style.translate = Math.round(x) + 'px ' + Math.round(y) + 'px';
    return right ? 'left' : 'right';
  }

  // While the pointer goes toward the open submenu it crosses other rows. They wait until it stops or turns away.
  function aim(rows, popup, pick) {
    var last = null, wait = null;
    function toward(e) {
      var p = popup();
      if (!p || !last) return false;
      var r = p.getBoundingClientRect(), right = r.left >= e.clientX, edge = right ? r.left : r.right;
      var before = Math.abs(edge - last.x), now = Math.abs(edge - e.clientX);
      if (now >= before) return false;
      // Where the way since the last point meets the submenu's edge.
      var y = last.y + (e.clientY - last.y) * before / (before - now);
      return y > r.top - 24 && y < r.bottom + 24;
    }
    var over = function (e) {
      var row = e.currentTarget;
      clearTimeout(wait);
      if (toward(e)) wait = setTimeout(function () { if (row.matches(':hover')) pick(row); }, 220);
      else pick(row);
    };
    var move = function (e) { last = { x: e.clientX, y: e.clientY }; };
    rows.forEach(function (r) { r.addEventListener('pointerenter', over); r.addEventListener('pointermove', move); });
    return function () { clearTimeout(wait); rows.forEach(function (r) { r.removeEventListener('pointerenter', over); r.removeEventListener('pointermove', move); }); };
  }

  // One for the page, whichever plugin came last.
  var sheet = document.getElementById('ven-motion') || document.createElement('style');
  sheet.id = 'ven-motion';
  sheet.textContent = '.ven-anchored{position:fixed!important;inset:0 auto auto 0!important;transform:none!important}'
    // Claude's own limit is for the place it had chosen. A list that is still too long fades at its end, and scrolls.
    + '.ven-anchored>*{max-height:calc(100vh - ' + 2 * EDGE + 'px)!important}.ven-anchored .cds-menu-scroller{scrollbar-width:none}.ven-moving .cds-menu-scroller{overflow:hidden!important}'
    + '.ven-glides{position:relative}.ven-glides>.ven-glide{position:absolute!important;top:0;min-width:0!important;margin:0!important;padding:0!important;min-height:0!important;pointer-events:none;z-index:0;transition:opacity .09s}'
    + '.ven-glides [role^="menuitem"][data-highlighted]:not(.ven-glide){background:none!important}'
    + '.ven-glides [role^="menuitem"]:not(.ven-glide)>*{position:relative;z-index:1}';
  document.head.appendChild(sheet);
  return { TIME: TIME, EASE: EASE, calm: calm, play: play, enter: enter, leave: leave, popup: popup, change: change, glide: glide, anchor: anchor, aim: aim };
})();
