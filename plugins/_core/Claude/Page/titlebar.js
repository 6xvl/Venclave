// For scripts in Claude's page: a button in the title bar of every chat that `shows(id)` says yes to, also in split view.
// It is made like the button next to it, so it follows Claude's look and themes. Needs find.js, chatof.js and icons.js.
//   titleButton({ name, shows(id), press(id), looks(id) }) gives { look, leave }; looks(id) is { label, icon, busy,
//   text, news }, with Claude's name for the icon. `text` stands beside the button. picture() can give an element for the icon
var ICON_BUTTON = 'button[data-cds-icon-only]';
var TITLE_BAR = {
  name: 'the title bar buttons', many: true, tell: true,   // one in each pane
  when: OPEN_CHAT,
  ways: ['.epitaxy-titlebar-end', function () { return Array.from(document.querySelectorAll('.epitaxy-titlebar [data-titlebar-share-slot]'), function (b) { return b.parentElement; }); }],
  right: function (bar) { return !!chatOf(bar) && !!bar.querySelector(ICON_BUTTON); },
  without: 'the Bots, Reload and Continue on this PC buttons',
};
var TITLE_ICON = {
  name: 'the icons in the title bar', many: true,
  when: '.dframe-pane .epitaxy-titlebar-end ' + ICON_BUTTON + ':not([data-ven-button],[data-venclave-pc])',
  ways: [ICON_BUTTON + ':not([data-ven-button]) [data-cds="Icon"]'],
  right: function (icon) { return !!icon.closest('.epitaxy-titlebar-end'); },
  without: 'the Bots and Reload buttons',
};
function titleButton(o) {
  var buttons = new Map(), left = false, mark = 'data-ven-' + o.name;
  var style = document.createElement('style');
  style.textContent = '@keyframes ven-wait{50%{opacity:.35}}[' + mark + '][aria-busy=true]{animation:ven-wait 1.2s ease-in-out infinite}'
    + '@media (prefers-reduced-motion:reduce){[' + mark + '][aria-busy=true]{animation:none;opacity:.5}}';
  document.head.append(style);

  function make(bar) {
    var icon = Array.from(bar.querySelectorAll('button[data-cds-icon-only] [data-cds="Icon"]')).find(function (i) { return !i.closest('[data-ven-button]'); });
    if (!icon) return null;
    // All of it, with the parts that show a press; without what ties it to the other's menu or tooltip.
    var b = icon.closest('button').cloneNode(true);
    Array.from(b.attributes).forEach(function (a) { if (!/^(type|class|data-cds.*)$/.test(a.name) || /pressed|indicator/.test(a.name)) b.removeAttribute(a.name); });
    b.setAttribute('data-ven-button', '');
    b.setAttribute(mark, '');
    if (o.picture) { var i = b.querySelector('[data-cds="Icon"]'); i.textContent = ''; i.append(o.picture()); }
    b.venText = document.createElement('span');
    b.venText.className = 'text-caption text-secondary';
    b.venText.style.cssText = 'min-width:0;flex:0 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;align-self:center;pointer-events:none';
    b.venText.setAttribute('role', 'status');
    b.addEventListener('click', function () { var id = chatOf(bar); if (id && o.shows(id)) { o.press(id); look(); } });
    return b;
  }

  function drop(b) { b.venText.remove(); b.remove(); }

  function look() {
    if (left || document.hidden) return;
    var bars = findAll(TITLE_BAR);
    buttons.forEach(function (b, bar) { if (bars.indexOf(bar) < 0) { drop(b); buttons.delete(bar); } });
    bars.forEach(function (bar) {
      var id = chatOf(bar), b = buttons.get(bar);
      if (!id || !o.shows(id)) { if (b) { drop(b); buttons.delete(bar); } return; }
      if (!b) { b = make(bar); if (!b) return; buttons.set(bar, b); }
      if (b.parentElement !== bar) bar.prepend(b.venText, b);
      var now = o.looks(id), key = JSON.stringify(now);
      if (b.venNow === key) return;
      b.venNow = key;
      b.venText.textContent = now.text || '';
      b.venText.hidden = !now.text;
      b.title = now.label;
      b.setAttribute('aria-label', now.label);
      b.setAttribute('aria-busy', String(!!now.busy));
      b.toggleAttribute('data-news', !!now.news);
      if (!now.icon) return;
      var icon = b.querySelector('[data-cds="Icon"]');
      iconLetter(now.icon).then(function (letter) { if (b.venNow === key && letter) icon.textContent = letter; });
    });
  }
  var timer = setInterval(look, 1000), unwatch = watchPoints([TITLE_BAR, TITLE_ICON, CHAT_OF], look);
  look();
  return { look: look, leave: function () { left = true; clearInterval(timer); unwatch(); buttons.forEach(drop); style.remove(); } };
}
