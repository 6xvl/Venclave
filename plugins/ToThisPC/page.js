// Runs in Claude's page. Puts a button into the title bar of every cloud chat, also in split view.
var before = window.__VenclaveToThisPC;
if (before) before.leave();

var CLOUD = /^(session|cse)_[A-Za-z0-9_]+$/, LABEL = 'Continue on this PC';
var buttons = new Map(), busy = new Set(), asked = [], waiting = null;

var style = document.createElement('style');
style.textContent = '@keyframes venclave-pc{50%{opacity:.35}}[data-venclave-pc][aria-busy=true]{animation:venclave-pc 1.2s ease-in-out infinite;pointer-events:none}'
  + '@media (prefers-reduced-motion:reduce){[data-venclave-pc][aria-busy=true]{animation:none;opacity:.5}}';
document.head.append(style);

// Made like the button next to it, so it follows Claude's look and themes.
function make(bar) {
  var like = bar.querySelector(ICON_BUTTON);
  if (!like) return null;
  var b = document.createElement('button');
  b.type = 'button';
  b.className = like.className;
  Array.from(like.attributes).forEach(function (a) { if (/^data-cds/.test(a.name) && !/pressed/.test(a.name)) b.setAttribute(a.name, a.value); });
  b.setAttribute('data-venclave-pc', '');
  b.setAttribute('aria-label', LABEL);
  b.title = LABEL;
  b.innerHTML = '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4H5a1.5 1.5 0 0 0-1.5 1.5v7h13v-7A1.5 1.5 0 0 0 15 4h-2M2 15.5h16M10 3v6M7.5 6.8 10 9.3l2.5-2.5"/></svg>';
  b.addEventListener('click', function () {
    var id = chatOf(bar);
    if (!id || !CLOUD.test(id) || busy.has(id)) return;
    busy.add(id); look();
    if (waiting) { waiting(id); waiting = null; } else asked.push(id);
  });
  return b;
}

function look() {
  if (document.hidden) return;
  var bars = findAll(TITLE_BAR);
  buttons.forEach(function (b, bar) { if (bars.indexOf(bar) < 0) { b.remove(); buttons.delete(bar); } });
  bars.forEach(function (bar) {
    var id = chatOf(bar), b = buttons.get(bar);
    if (!id || !CLOUD.test(id)) { if (b) { b.remove(); buttons.delete(bar); } return; }
    if (!b) { b = make(bar); if (!b) return; buttons.set(bar, b); }
    if (b.parentElement !== bar) bar.prepend(b);
    var now = String(busy.has(id));
    if (b.getAttribute('aria-busy') !== now) b.setAttribute('aria-busy', now);
  });
}
var timer = setInterval(look, 1000), unwatch = watchPoints([TITLE_BAR, CHAT_OF], look);

window.__VenclaveToThisPC = {
  // Waits until a button is pressed and gives the chat.
  next: function () { return asked.length ? Promise.resolve(asked.shift()) : new Promise(function (r) { waiting = r; }); },
  done: function (id) { busy.delete(id); look(); },
  leave: function () {
    clearInterval(timer);
    unwatch();
    if (waiting) waiting(null);
    buttons.forEach(function (b) { b.remove(); });
    style.remove();
    delete window.__VenclaveToThisPC;
  },
};
look();
