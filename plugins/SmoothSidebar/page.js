// Runs in Claude's page. Claude shows and hides its sidebar at once. This moves the same elements from where they were to
// where they are now, and changes nothing about when or how the sidebar opens.
var before = window.__VenclaveSmooth;
if (before) before.leave();

var MS = 240, EASE = 'cubic-bezier(.3,0,.1,1)';
var root = null, moving = [], open = null, look = null, peek = false;

function calm() { return matchMedia('(prefers-reduced-motion:reduce)').matches || !!document.querySelector('[data-reduce-motion="true"]'); }
function room() { var c = document.querySelector('.dframe-content-inner'); return c ? parseFloat(getComputedStyle(c).paddingInlineStart) || 0 : 0; }
function stop() { moving.forEach(function (a) { a.cancel(); }); moving = []; }
function move(e, frames) { if (e) moving.push(e.animate(frames, { duration: MS, easing: EASE })); }

// How it looks while it is open: once it is hidden Claude has other colours for it.
function remember() {
  var side = document.querySelector('.dframe-sidebar');
  if (!open || moving.length || !side) return;
  var s = getComputedStyle(side), r = side.getBoundingClientRect();
  var list = side.querySelector('.dframe-nav-scroll');
  look = { color: s.backgroundColor, list: list ? getComputedStyle(list).backgroundColor : '', left: r.left, top: r.top, width: r.width };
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
    if (!peek) move(side, [{ transform: 'translateX(' + rtl * (start - full) + 'px)' }, { transform: 'none' }]);
  } else if (look) {
    var wide = look.width, at = from === null ? wide : from, r = body.getBoundingClientRect(), t = new DOMMatrix(getComputedStyle(body).transform);
    var x = look.left - (r.left - t.m41), height = r.top - look.top;   // from where Claude keeps it hidden to where it was
    var frame = function (left) { return { opacity: 1, clipPath: 'inset(' + -height + 'px 0 0 0)', backgroundColor: look.color, boxShadow: '0 ' + -height + 'px 0 0 ' + look.color, borderRadius: '0', transform: 'translateX(' + (x + rtl * left) + 'px)' }; };
    move(document.querySelector('.dframe-content-inner'), [{ paddingInlineStart: at + 'px' }, { paddingInlineStart: to + 'px' }]);
    move(body, [frame(at - wide), frame(-wide)]);
    var list = body.querySelector('.dframe-nav-scroll');
    if (list && look.list) move(list, [{ backgroundColor: look.list }, { backgroundColor: look.list }]);
    body.querySelectorAll('.df-nav-scroll-box').forEach(function (b) { move(b, [{ clipPath: 'none' }, { clipPath: 'none' }]); });
  }
  var mine = moving;
  Promise.allSettled(mine.map(function (a) { return a.finished; })).then(function () { if (moving === mine) { moving = []; remember(); } });
}
// Claude shows the hidden one while the mouse is at the edge: that is its own move, and not to be covered. The chat moves on.
// `peek` stays what it was until now, since Claude can open it and end this in one step.
function hover() {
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
    stop(); watch.disconnect(); page.disconnect();
    ['pointerdown', 'keydown'].forEach(function (n) { window.removeEventListener(n, press, true); });
    delete window.__VenclaveSmooth;
  },
};
