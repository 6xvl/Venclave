// The menu for / in the message box. It has submenus and switches, so it stays Claude's own, and only moves and lights up
// like the model menu. Its settings for the chat stand two on a line, and what they show isn't shown under the message box again.
function slashMenu() {
  var MENU = '[role="menu"][data-positioning="floating"]', ROW = '[role^="menuitem"]', FROM = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
  var open = new Map(), holders = new Map(), heirs = new WeakSet();

  var sheet = document.createElement('style');
  var CHATS = ':is([data-session-id^="local_"],[data-session-id^="session_"],[data-session-id^="cse_"]) ';   // a new chat still needs them
  sheet.textContent = [
    '.ven-slash .ven-glide{background:color-mix(in srgb,currentColor 10%,transparent)!important}',
    CHATS + ':is([data-testid="composer-row-environment"],[data-testid="composer-mode-chip"]:not(:has(.text-warning))){display:none!important}',
    // A mode that Claude warns about stays in sight, as a dot in the colour of the warning. Its tooltip says which.
    CHATS + '[data-testid="composer-mode-chip"]:has(.text-warning){background:none!important}',
    CHATS + '[data-testid="composer-mode-chip"]:has(.text-warning) button{display:none!important}',
    CHATS + '[data-testid="composer-mode-chip"] .text-warning{font-size:0!important;padding:0 6px!important;display:flex;align-items:center;height:100%}',
    CHATS + '[data-testid="composer-mode-chip"] .text-warning::before{content:"";width:8px;height:8px;border-radius:50%;background:currentColor}',
    '.ven-slash:has([data-ven-short]){width:324px!important}',
    '[data-ven-pairs]{display:grid!important;grid-template-columns:minmax(0,1fr) minmax(0,1fr)}[data-ven-pairs]>*{grid-column:1/-1}',
    '[data-ven-pairs]>[data-ven-short]{grid-column:auto;min-width:0;min-height:0!important;height:28px;padding-block:0!important;font-size:12.5px}',
    // The value says enough. What it is of is in the tooltip, and still there for a screen reader.
    '[data-ven-short="value"]>:first-child{position:absolute!important;opacity:0;pointer-events:none}',
    '[data-ven-short="value"]>:nth-child(2){flex:1 1 auto!important;min-width:0;overflow:hidden;font-size:inherit!important;color:var(--cds-text-primary)!important}',
    '[data-ven-short] [data-cds="Switch"]{zoom:.8}',
  ].join('\n');
  document.head.appendChild(sheet);

  function isInner(menu) { return menu.hasAttribute('data-slash-menu-nested'); }

  function size(menu) { return { width: menu.offsetWidth, height: menu.offsetHeight }; }

  // The side it comes from.
  function sideOf(menu) { return FROM[(menu.getAttribute('data-placement') || 'top').split('-')[0]] || 'bottom'; }

  function long(menu) {
    menu.querySelectorAll('[data-ven-short],[data-ven-pairs]').forEach(function (e) {
      if (e.venTitle) { e.removeAttribute('title'); e.venTitle = false; }
      e.removeAttribute('data-ven-short');
      e.removeAttribute('data-ven-pairs');
    });
  }

  // The settings stand between two lines, with more commands after them. What is found while someone types has no such place.
  function shorten(menu) {
    long(menu);
    var lines = menu.querySelectorAll('[role="separator"]'), list = lines.length === 2 && lines[0].parentElement;
    if (!list || lines[1].parentElement !== list || !lines[1].nextElementSibling) return;
    list.setAttribute('data-ven-pairs', '');
    for (var e = lines[0].nextElementSibling; e && e !== lines[1]; e = e.nextElementSibling) {
      if (!e.matches(ROW)) continue;
      var value = e.children[1], says = value && value.matches('.text-caption') && value.textContent.trim();
      e.setAttribute('data-ven-short', says ? 'value' : 'name');
      if (says && !e.title) { e.title = e.children[0].textContent + ': ' + says; e.venTitle = true; }
    }
  }

  function begin(menu) {
    if (!isInner(menu)) shorten(menu);
    var side = sideOf(menu), scroller = menu.querySelector('.cds-menu-scroller') || menu;
    var now = { menu: menu, root: menu.closest('.cds-root') || menu.parentElement, side: side, size: size(menu), scroller: scroller, top: 0, glide: Motion.glide(scroller, ROW, true) };
    now.scrolled = function () { now.top = scroller.scrollTop; };
    scroller.addEventListener('scroll', now.scrolled, { passive: true });
    menu.classList.add('ven-slash');
    open.set(menu, now);
    if (!heirs.has(menu)) Motion.enter(menu, side);
  }

  // Other rows, so another size. Claude puts it back at the message box with every step of that.
  function changed(now) {
    var menu = now.menu, was = menu.classList.contains('ven-moving') ? size(menu) : now.size;
    if (!isInner(menu)) shorten(menu);
    if (now.side === 'bottom' || now.side === 'top') Motion.change(menu, function () { now.size = size(menu); }, was);
    now.glide.follow();
  }

  function end(now) {
    now.glide.leave();
    now.scroller.removeEventListener('scroll', now.scrolled);
    now.menu.classList.remove('ven-slash');
    long(now.menu);
    open.delete(now.menu);
  }

  // Claude takes it out of the page at once, so a picture of it goes instead.
  function fade(now) {
    var root = now.root.cloneNode(false), menu = now.menu.cloneNode(true);
    root.inert = true;
    root.setAttribute('aria-hidden', 'true');
    root.style.pointerEvents = 'none';
    [menu].concat(Array.from(menu.querySelectorAll('[id]'))).forEach(function (e) { e.removeAttribute('id'); });
    menu.removeAttribute('role');
    menu.removeAttribute('data-positioning');
    root.appendChild(menu);
    document.body.appendChild(root);
    var scroller = menu.querySelector('.cds-menu-scroller');
    if (scroller) scroller.scrollTop = now.top;
    Motion.leave(menu, now.side);
    setTimeout(function () { root.remove(); }, Motion.TIME.quick);
  }

  function look() {
    var there = [], gone = [];
    holders.forEach(function (_, holder) { if (holder.isConnected) there.push.apply(there, holder.querySelectorAll(MENU)); });
    open.forEach(function (now) { if (there.indexOf(now.menu) < 0) gone.push(now); });
    var next = there.filter(function (m) { return !open.has(m); });
    // One in place of another, as when typing starts to filter, is the same menu to the person.
    gone.forEach(function (now) {
      var heir = next.find(function (m) { return sideOf(m) === now.side; });
      if (heir) heirs.add(heir); else if (!Motion.calm()) fade(now);
      end(now);
    });
    // Claude hides it until it has a place.
    var fresh = next.filter(function (m) { return m.style.visibility !== 'hidden'; });
    fresh.forEach(begin);
    return fresh;
  }

  function hold(holder) {
    var seen = new MutationObserver(function (all) {
      var fresh = look();
      open.forEach(function (now) {
        if (fresh.indexOf(now.menu) < 0 && all.some(function (c) { return c.type !== 'attributes' && now.menu.contains(c.target) && !ours(c); })) changed(now);
      });
    });
    seen.observe(holder, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['style'] });
    holders.set(holder, seen);
  }
  function ours(c) { return c.type === 'childList' && Array.from(c.addedNodes).concat(Array.from(c.removedNodes)).every(function (n) { return n.classList && n.classList.contains('ven-glide'); }); }

  // Its place is made right under the body each time.
  var body = new MutationObserver(function (all) {
    all.forEach(function (c) { c.addedNodes.forEach(function (n) { if (n.nodeType === 1 && !n.inert && n.id !== 'portal-root' && !holders.has(n)) hold(n); }); });
    look();
    holders.forEach(function (seen, holder) { if (!holder.isConnected) { seen.disconnect(); holders.delete(holder); } });
  });
  body.observe(document.body, { childList: true });

  return { leave: function () {
    body.disconnect();
    holders.forEach(function (seen) { seen.disconnect(); });
    open.forEach(end);
    sheet.remove();
  } };
}
