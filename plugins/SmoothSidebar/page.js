// Runs in Claude's page. Claude shows and hides its sidebar at once. This moves the same elements from where they were to
// where they are now, and changes nothing about when the sidebar opens. The one that comes at the edge slides too, and has
// the colour of the open one, so that a click which keeps it open changes only the chat's place.
var before = window.__VenclaveSmooth;
if (before) before.leave();

var MS = 240, EASE = 'cubic-bezier(.3,0,.1,1)';
var root = null, moving = [], open = null, look = null, peek = false;
var HID = '.dframe-root[data-collapsed]:not([data-phone-sheet])', BODY = ' .dframe-sidebar .dframe-sidebar-body';
var BAND = ' .dframe-chrome-bar .dframe-chrome-peek-band';   // the part of the floating one that is in the title bar
var SWITCH = ' .dframe-chrome-bar [data-chrome-switcher]';   // the icons at the far end of that part; the ones before it stay on the screen
var ICONS = SWITCH + ' .df-app-switch';   // what is around it has no box (display:contents), so it can't be moved
function rule(before, end, css) { return [BODY, BAND, ICONS].map(function (e) { return before + HID + end + e; }).join() + '{' + css + '}'; }
var LIVELY = ':root:not([data-reduce-motion=true]) ', SLIDE = 'transition:transform ' + MS + 'ms ' + EASE + ',opacity 0s ';
// The list is shown on its way out by a rule and not by an animation: Chromium 156 ends the page when the clip and the colour
// of the list are animated together.
var sheet = document.createElement('style');
sheet.textContent = HID + BODY + ',' + HID + BODY + ' .dframe-nav-scroll{background-color:var(--df-web-sidebar-bg)!important}'
  + HID + BODY + ' .df-sidebar-ground,' + HID + BODY + ' .df-section-lifted:before{--df-web-sidebar-bg:inherit!important}'
  + HID + BAND + ',' + HID + ' .dframe-sidebar-edge-hint{background-color:var(--ven-side,var(--cds-surface-popover))!important}'
  // No shadow of the list on its part in the title bar: the two are one.
  + HID + '[data-wco]:is([data-hovering],[data-peeked]:not([data-drawn-as]))' + BODY + ':not([data-closing]){clip-path:inset(0 -60px -60px)}'
  + HID + '[data-ven-closing] .df-nav-scroll-box{clip-path:none!important;transition:none!important}'
  + '@media (prefers-reduced-motion:no-preference){' + rule(LIVELY, '', 'transform:translateX(calc(-1*var(--df-peek-width)))')
  + rule(':root:is([dir=rtl],[data-sidebar-at-end]):not([data-reduce-motion=true]) ', '', 'transform:translateX(var(--df-peek-width))')
  + rule(':root' + LIVELY, '[data-hovering]', 'transform:none')
  // They have all the room after the icons that stay, and are not seen before it.
  + '.dframe-root[data-wco]' + SWITCH + '{flex:1;justify-content:flex-end;app-region:initial;clip-path:inset(-8px -8px -8px 0)}'
  + ':root:is([dir=rtl],[data-sidebar-at-end]) .dframe-root[data-wco]' + SWITCH + '{clip-path:inset(-8px 0 -8px -8px)}'
  + '.dframe-root[data-wco]:not([data-collapsed])' + ICONS + '{app-region:no-drag}'
  + LIVELY + HID + '[data-peeked]' + SWITCH + '{transition:opacity 0s ' + MS + 'ms,visibility 0s ' + MS + 'ms!important}'
  + LIVELY + HID + '[data-peeked][data-hovering]' + SWITCH + '{transition:none!important}'
  + LIVELY + HID + '[data-ven-closing]' + SWITCH + '{opacity:1!important;visibility:visible!important;transition:none!important}'
  + rule(LIVELY, '[data-peeked]', SLIDE + MS + 'ms!important') + rule(LIVELY, '[data-peeked][data-hovering]', SLIDE + '0s!important') + '}';
document.head.append(sheet);

function calm() { return matchMedia('(prefers-reduced-motion:reduce)').matches || !!document.querySelector('[data-reduce-motion="true"]'); }
function room() { var c = document.querySelector('.dframe-content-inner'); return c ? parseFloat(getComputedStyle(c).paddingInlineStart) || 0 : 0; }
// The title bar does not know the sidebar's colour, so it is told.
function tint() {
  var body = open || !root.hasAttribute('data-hovering') ? null : document.querySelector('.dframe-sidebar-body');
  if (body) root.style.setProperty('--ven-side', getComputedStyle(body).backgroundColor);
}
function stop() { moving.forEach(function (a) { a.cancel(); }); moving = []; if (root) root.removeAttribute('data-ven-closing'); }
function move(e, frames) { if (e) moving.push(e.animate(frames, { duration: MS, easing: EASE })); }

// Where it is while it is open.
function remember() {
  var side = document.querySelector('.dframe-sidebar');
  if (!open || moving.length || !side) return;
  var s = getComputedStyle(side), r = side.getBoundingClientRect();
  look = { color: s.backgroundColor, left: r.left, top: r.top, width: r.width };
}
// The icons at the far end of the title bar are a part of the sidebar, so they move with it.
function icons(from, to) {
  document.querySelectorAll(ICONS).forEach(function (e) { move(e, [{ transform: 'translateX(' + from + 'px)' }, { transform: 'translateX(' + to + 'px)' }]); });
}
function change() {
  var now = !root.hasAttribute('data-collapsed');
  if (now === open) return;
  open = now;
  // In the middle of the last move: go on from there.
  var from = moving.length ? room() : null;
  stop();
  var to = room(), side = document.querySelector('.dframe-sidebar'), body = document.querySelector('.dframe-sidebar-body');
  if (calm() || document.hidden || !side || !body) return remember();
  var rtl = getComputedStyle(side).direction === 'rtl' ? -1 : 1;
  if (now) {
    remember();
    var full = to || side.getBoundingClientRect().width, start = from === null ? 0 : from;
    move(document.querySelector('.dframe-content-inner'), [{ paddingInlineStart: start + 'px' }, { paddingInlineStart: to + 'px' }]);
    if (!peek) {
      move(side, [{ transform: 'translateX(' + rtl * (start - full) + 'px)' }, { transform: 'none' }]);
      icons(rtl * (start - full), 0);
    }
  } else if (look) {
    var wide = look.width, at = from === null ? wide : from, r = body.getBoundingClientRect(), t = new DOMMatrix(getComputedStyle(body).transform);
    var x = look.left - (r.left - t.m41), height = r.top - look.top;   // from where Claude keeps it hidden to where it was
    var frame = function (left) { return { opacity: 1, clipPath: 'inset(' + -height + 'px 0 0 0)', boxShadow: '0 ' + -height + 'px 0 0 ' + look.color, borderRadius: '0', transform: 'translateX(' + (x + rtl * left) + 'px)' }; };
    move(document.querySelector('.dframe-content-inner'), [{ paddingInlineStart: at + 'px' }, { paddingInlineStart: to + 'px' }]);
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
  if (peek) moving.forEach(function (a) { if (!a.effect.target.matches('.dframe-content-inner')) a.cancel(); });
}

var watch = new MutationObserver(function () { change(); hover(); });
function find() {
  var r = document.querySelector('.dframe-root');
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

window.__VenclaveSmooth = {
  leave: function () {
    stop(); watch.disconnect(); page.disconnect(); sheet.remove();
    if (root) root.style.removeProperty('--ven-side');
    ['pointerdown', 'keydown'].forEach(function (n) { window.removeEventListener(n, press, true); });
    delete window.__VenclaveSmooth;
  },
};
