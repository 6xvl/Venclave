// Runs in Claude's page. Claude shows and hides its sidebar at once. This moves the same elements from where they were to
// where they are now, and changes nothing about when the sidebar opens. The one that comes at the edge slides too, and has
// the colour of the open one, so that a click which keeps it open changes only the chat's place.
var before = window.__VenclaveSmooth;
if (before) before.leave();

var MS = 240, EASE = 'cubic-bezier(.3,0,.1,1)';
var root = null, moving = [], open = null, look = null, peek = false;
var HID = SIDEBAR.frame + '[data-collapsed]:not([data-phone-sheet])', BODY = ' ' + SIDEBAR.side + ' ' + SIDEBAR.body;
var BAND = ' ' + SIDEBAR.bar + ' ' + SIDEBAR.band;   // the part of the floating one that is in the title bar
var SWITCH = ' ' + SIDEBAR.bar + ' ' + SIDEBAR.switcher;   // the icons at the far end of that part; the ones before it stay on the screen
var ICONS = SWITCH + ' ' + SIDEBAR.app;   // what is around it has no box (display:contents), so it can't be moved
function rule(before, end, css) { return [BODY, BAND, ICONS].map(function (e) { return before + HID + end + e; }).join() + '{' + css + '}'; }
var LIVELY = ':root:not([data-reduce-motion=true]) ', SLIDE = 'transition:transform ' + MS + 'ms ' + EASE + ',opacity 0s ';
// The list is shown on its way out by a rule and not by an animation: Chromium 156 ends the page when the clip and the colour
// of the list are animated together.
var sheet = document.createElement('style');
sheet.textContent = HID + BODY + ',' + HID + BODY + ' ' + SIDEBAR.list + '{background-color:var(--df-web-sidebar-bg)!important}'
  + HID + BODY + ' ' + SIDEBAR.ground + ',' + HID + BODY + ' ' + SIDEBAR.lifted + ':before{--df-web-sidebar-bg:inherit!important}'
  + HID + BAND + ',' + HID + ' ' + SIDEBAR.edge + '{background-color:var(--ven-side,var(--cds-surface-popover))!important}'
  // No shadow of the list on its part in the title bar: the two are one.
  + HID + '[data-wco]:is([data-hovering],[data-peeked]:not([data-drawn-as]))' + BODY + ':not([data-closing]){clip-path:inset(0 -60px -60px)}'
  + HID + '[data-ven-closing] ' + SIDEBAR.listBox + '{clip-path:none!important;transition:none!important}'
  + '@media (prefers-reduced-motion:no-preference){' + rule(LIVELY, '', 'transform:translateX(calc(-1*var(--df-peek-width)))')
  + rule(':root:is([dir=rtl],[data-sidebar-at-end]):not([data-reduce-motion=true]) ', '', 'transform:translateX(var(--df-peek-width))')
  + rule(':root' + LIVELY, '[data-hovering]', 'transform:none')
  // They have all the room after the icons that stay, and are not seen before it.
  + SIDEBAR.frame + '[data-wco]' + SWITCH + '{flex:1;justify-content:flex-end;app-region:initial;clip-path:inset(-8px -8px -8px 0)}'
  + ':root:is([dir=rtl],[data-sidebar-at-end]) ' + SIDEBAR.frame + '[data-wco]' + SWITCH + '{clip-path:inset(-8px 0 -8px -8px)}'
  + SIDEBAR.frame + '[data-wco]:not([data-collapsed])' + ICONS + '{app-region:no-drag}'
  + LIVELY + HID + '[data-peeked]' + SWITCH + '{transition:opacity 0s ' + MS + 'ms,visibility 0s ' + MS + 'ms!important}'
  + LIVELY + HID + '[data-peeked][data-hovering]' + SWITCH + '{transition:none!important}'
  + LIVELY + HID + '[data-ven-closing]' + SWITCH + '{opacity:1!important;visibility:visible!important;transition:none!important}'
  + rule(LIVELY, '[data-peeked]', SLIDE + MS + 'ms!important') + rule(LIVELY, '[data-peeked][data-hovering]', SLIDE + '0s!important') + '}';
document.head.append(sheet);

function calm() { return matchMedia('(prefers-reduced-motion:reduce)').matches || !!document.querySelector('[data-reduce-motion="true"]'); }
function room() { var c = sidebarPart('content'); return c ? parseFloat(getComputedStyle(c).paddingInlineStart) || 0 : 0; }
// The title bar does not know the sidebar's colour, so it is told.
function tint() {
  var body = open || !root.hasAttribute('data-hovering') ? null : sidebarPart('body');
  if (body) root.style.setProperty('--ven-side', getComputedStyle(body).backgroundColor);
}
function stop() { moving.forEach(function (a) { a.cancel(); }); moving = []; if (root) root.removeAttribute('data-ven-closing'); }
function move(e, frames) { if (e) moving.push(e.animate(frames, { duration: MS, easing: EASE })); }

// Where it is while it is open.
function remember() {
  var side = sidebarPart('side');
  if (!open || moving.length || !side) return;
  var s = getComputedStyle(side), r = side.getBoundingClientRect();
  look = { color: s.backgroundColor, left: r.left, top: r.top, width: r.width };
}
// The icons at the far end of the title bar are a part of the sidebar, so they move with it.
function icons(from, to) {
  document.querySelectorAll(SWITCH_ICONS).forEach(function (e) { move(e, [{ transform: 'translateX(' + from + 'px)' }, { transform: 'translateX(' + to + 'px)' }]); });
}
function change() {
  var now = !root.hasAttribute('data-collapsed');
  if (now === open) return;
  open = now;
  // In the middle of the last move: go on from there.
  var from = moving.length ? room() : null;
  stop();
  var to = room(), side = sidebarPart('side'), body = sidebarPart('body');
  if (calm() || document.hidden || !side || !body) return remember();
  var rtl = getComputedStyle(side).direction === 'rtl' ? -1 : 1;
  if (now) {
    remember();
    var full = to || side.getBoundingClientRect().width, start = from === null ? 0 : from;
    move(sidebarPart('content'), [{ paddingInlineStart: start + 'px' }, { paddingInlineStart: to + 'px' }]);
    if (!peek) {
      move(side, [{ transform: 'translateX(' + rtl * (start - full) + 'px)' }, { transform: 'none' }]);
      icons(rtl * (start - full), 0);
    }
  } else if (look) {
    var wide = look.width, at = from === null ? wide : from, r = body.getBoundingClientRect(), t = new DOMMatrix(getComputedStyle(body).transform);
    var x = look.left - (r.left - t.m41), height = r.top - look.top;   // from where Claude keeps it hidden to where it was
    var frame = function (left) { return { opacity: 1, clipPath: 'inset(' + -height + 'px 0 0 0)', boxShadow: '0 ' + -height + 'px 0 0 ' + look.color, borderRadius: '0', transform: 'translateX(' + (x + rtl * left) + 'px)' }; };
    move(sidebarPart('content'), [{ paddingInlineStart: at + 'px' }, { paddingInlineStart: to + 'px' }]);
    root.setAttribute('data-ven-closing', '');
    move(body, [frame(at - wide), frame(-wide)]);
    icons(rtl * (at - wide), rtl * -wide);
  }
  var mine = moving;
  Promise.allSettled(mine.map(function (a) { return a.finished; })).then(function () { if (moving === mine) { stop(); remember(); } });
}
// Claude shows the hidden one while the mouse is at the edge: that is the sheet's move, and not to be covered. The chat moves on.
// `peek` stays what it was until now, since Claude can open it and end this in one step.
function hover() {
  tint();
  peek = !open && root.hasAttribute('data-hovering') && root.hasAttribute('data-peeked');
  if (peek) moving.forEach(function (a) { if (!a.effect.target.matches(SIDEBAR.content)) a.cancel(); });
}

var watch = new MutationObserver(function () { change(); hover(); });
function find() {
  var r = sidebarPart('frame');
  if (r === root || !r) return;
  stop(); watch.disconnect();
  root = r; open = !r.hasAttribute('data-collapsed');
  watch.observe(r, { attributes: true, attributeFilter: ['data-collapsed', 'data-hovering', 'data-peeked'] });
  remember();
}
var page = new MutationObserver(function () { if (!root || !root.isConnected) find(); });
page.observe(document.documentElement, { childList: true, subtree: true });
function press(e) { if (e.type === 'pointerdown' || e.ctrlKey || e.metaKey) remember(); }
['pointerdown', 'keydown'].forEach(function (n) { window.addEventListener(n, press, true); });
find();
var tidy = TIDY ? tidySidebar() : null;
var unwatch = watchPoints([SIDEBAR_FRAME].concat(tidy ? tidy.points : []), tidy && tidy.look);

window.__VenclaveSmooth = {
  leave: function () {
    stop(); watch.disconnect(); page.disconnect(); sheet.remove(); unwatch(); if (tidy) tidy.leave();
    if (root) root.style.removeProperty('--ven-side');
    ['pointerdown', 'keydown'].forEach(function (n) { window.removeEventListener(n, press, true); });
    delete window.__VenclaveSmooth;
  },
};
