// Runs in Claude's page. Draws the rows from count.js in Claude's Context popup, in place of its list. Its own controls stay.
// Claude's list is only hidden: one click shows it, and it stays when there is no fresh count.
var before = window.__VenclaveContext;
if (before) before.leave();

var COLORS = { work: '#a78bfa', talk: '#fb923c', extra: '#34d399', always: '#60a5fa', unknown: '#8b8798' }, PATIENCE = 10000, AGAIN = 5000;
var ARROW = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4.5 2.5 3.5 3.5-3.5 3.5"/></svg>';
var open = null;

var style = document.createElement('style');
style.textContent = '[data-venclave-off]{display:none!important}'
  + '.vc-ctx{padding:2px 8px 4px;font-size:13px;line-height:1.35;font-variant-numeric:tabular-nums}.vc-ctx .vc-dim{opacity:.68;font-size:12px}'
  + '.vc-ctx .vc-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;padding:0 8px}.vc-ctx .vc-big{font-size:18px;font-weight:600}'
  + '.vc-ctx .vc-bar{display:flex;gap:2px;height:6px;border-radius:3px;overflow:hidden;background:color-mix(in srgb,currentColor 12%,transparent);margin:8px 8px 10px}.vc-ctx .vc-bar i{min-width:2px}'
  + '.vc-ctx button{all:unset;box-sizing:border-box;cursor:pointer}.vc-ctx button:focus-visible{outline:2px solid currentColor;outline-offset:-2px;border-radius:8px}'
  + '.vc-ctx .vc-row{box-sizing:border-box;display:grid;grid-template-columns:1fr 84px 44px 12px;align-items:center;gap:8px;width:100%;min-height:30px;padding:0 8px;border-radius:8px}.vc-ctx button.vc-row:hover,.vc-ctx .vc-row[aria-expanded=true]{background:color-mix(in srgb,currentColor 7%,transparent)}'
  + '.vc-ctx .vc-row span,.vc-ctx .vc-more span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vc-ctx .vc-num{text-align:end}'
  + '.vc-ctx .vc-size{height:6px;border-radius:3px;background:color-mix(in srgb,currentColor 9%,transparent)}.vc-ctx .vc-size i{display:block;height:100%;min-width:3px;border-radius:3px}'
  + '.vc-ctx .vc-row svg{opacity:.55;transition:transform .15s}.vc-ctx .vc-row[aria-expanded=true] svg{transform:rotate(90deg)}@media (prefers-reduced-motion:reduce){.vc-ctx .vc-row svg{transition:none}}'
  + '.vc-ctx .vc-more{padding:4px 8px 8px 16px;font-size:12px}.vc-ctx .vc-more>div+div{display:grid;grid-template-columns:1fr 44px 12px;gap:8px;min-height:22px;align-items:center}'
  + '.vc-ctx .vc-foot{display:flex;justify-content:space-between;gap:8px;padding:6px 8px 0}.vc-ctx .vc-foot button{text-decoration:underline;text-underline-offset:2px}';
document.head.append(style);

function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
function api() { var web = window['claude.web']; return web && web.LocalSessions && web.LocalSessions.getContextUsage ? web.LocalSessions : null; }

// Claude's part of the popup: the headline, the meter and the lists. What lies between, the setting for compacting, is kept.
function theirs(popup) {
  var line = popup.querySelector('[data-rail-context-summary]'), head = line && line.parentElement && line.parentElement.parentElement, box = head && head.parentElement;
  return box ? { line: line, head: head, box: box } : null;
}
function hide(o, on) {
  var t = theirs(o.popup);
  o.popup.querySelectorAll('[data-venclave-off]').forEach(function (e) { e.removeAttribute('data-venclave-off'); });
  if (!on || !t) return;
  t.head.setAttribute('data-venclave-off', '');
  var lists = t.box.lastElementChild;
  if (lists !== t.head && lists !== o.mine && !lists.querySelector('[role="combobox"]')) lists.setAttribute('data-venclave-off', '');
}

function draw(o) {
  var c = o.count, mine = o.mine, focused = mine.contains(document.activeElement) && document.activeElement.dataset.key;
  mine.textContent = '';
  if (!c && !o.plain) mine.append(el('div', 'vc-dim', 'Counting\u2026'));
  if (c && !o.plain) {
    var left = c.limit - c.total, head = el('div', 'vc-head'), used = el('div', 'vc-dim', Math.min(100, Math.floor(c.total / c.limit * 100)) + '% full');
    used.title = short(c.total) + ' of ' + short(c.limit) + ' used';
    head.append(el('div', 'vc-big', left > 0 ? short(left) + ' left' : c.compacts ? 'Compacts next' : 'Full'), used);
    head.title = c.compacts ? 'Claude sums the chat up by itself when nothing is left' : '';
    mine.append(head);
    var bar = el('div', 'vc-bar');
    bar.setAttribute('aria-hidden', 'true');
    c.rows.forEach(function (r) { var i = el('i'); i.style.cssText = 'width:' + r.tokens / Math.max(c.limit, c.total) * 100 + '%;background:' + COLORS[r.id]; bar.append(i); });
    mine.append(bar);
    var most = Math.max.apply(null, c.rows.map(function (r) { return r.tokens; }));
    c.rows.forEach(function (r) {
      var wide = o.wide === r.id, row = el(r.parts.length ? 'button' : 'div', 'vc-row'), size = el('div', 'vc-size'), fill = el('i');
      fill.style.cssText = 'width:' + r.tokens / most * 100 + '%;background:' + COLORS[r.id];
      size.append(fill);
      size.setAttribute('aria-hidden', 'true');
      row.title = r.hint;
      row.append(el('span', '', r.name), size, el('div', 'vc-num', short(r.tokens)));
      if (r.parts.length) row.insertAdjacentHTML('beforeend', ARROW);
      mine.append(row);
      if (!r.parts.length) return;
      row.type = 'button';
      row.dataset.key = r.id;
      row.setAttribute('aria-expanded', String(wide));
      row.onclick = function () { o.wide = wide ? null : r.id; draw(o); };
      if (!wide) return;
      var more = el('div', 'vc-more');
      more.append(el('div', 'vc-dim', r.hint));
      r.parts.forEach(function (p) { var d = el('div'); d.append(el('span', '', p.name), el('div', 'vc-num', short(p.tokens))); more.append(d); });
      mine.append(more);
    });
  }
  var foot = el('div', 'vc-foot vc-dim'), swap = el('button', '', o.plain ? 'Show the short view' : "Show Claude's list");
  swap.type = 'button';
  swap.dataset.key = 'swap';
  swap.onclick = function () { o.plain = !o.plain; hide(o, !o.plain); draw(o); };
  foot.append(el('span', '', c && !o.plain ? 'Parts are estimates' : ''), swap);
  mine.append(foot);
  // Everything was drawn anew: whoever was here with the keyboard stays here.
  var back = focused && (mine.querySelector('[data-key="' + focused + '"]') || swap);
  if (back) back.focus({ preventScroll: true });
}

function shut(o) {
  clearInterval(o.timer);
  o.watch.disconnect();
  hide(o, false);
  o.mine.remove();
  if (open === o) open = null;
}

function ask(o) {
  if (o.asking) return;
  var t = theirs(o.popup);
  o.asking = true;
  o.seen = t && t.line.textContent;
  var late = new Promise(function (_, no) { setTimeout(no, PATIENCE, new Error('late')); });
  var count = Promise.resolve().then(function () { return api().getContextUsage(o.chat, { detail: 'full' }); });
  Promise.race([count, late]).then(rowsOf, function () { return null; }).then(function (count) {
    o.asking = false;
    if (open !== o) return;
    // An older count is not kept: it would look like the present one.
    if (count) { o.count = count; draw(o); } else shut(o);
  });
}

function begin(popup, chat) {
  if (open) { if (open.popup === popup) return; shut(open); }
  var t = theirs(popup);
  if (!t) return;
  var o = open = { popup: popup, chat: chat, mine: el('div', 'vc-ctx'), count: null, wide: null, plain: false };
  t.box.prepend(o.mine);
  hide(o, true);
  // Claude can add its lists later or draw them again.
  o.watch = new MutationObserver(function () { if (!o.plain) hide(o, true); });
  o.watch.observe(t.box, { childList: true });
  draw(o);
  ask(o);
  // Counted again while it is open and the chat goes on.
  o.timer = setInterval(function () {
    var now = theirs(popup);
    if (!popup.isConnected || !now) return shut(o);
    if (o.mine.parentElement !== now.box) { now.box.prepend(o.mine); o.watch.disconnect(); o.watch.observe(now.box, { childList: true }); }
    if (!o.plain) hide(o, true);
    if (now.line.textContent !== o.seen) ask(o);
  }, AGAIN);
}

// The popup comes a few frames after the press.
function pressed(e) {
  var button = e.target instanceof Element && e.target.closest('button[aria-haspopup="dialog"]');
  if (!button || !api()) return;
  var tries = 30;
  (function look() {
    var popup = button.getAttribute('aria-expanded') === 'true' && document.getElementById(button.getAttribute('aria-controls'));
    if (popup && popup.querySelector('[data-rail-context-summary]')) {
      var chat = chatOf(button);
      if (chat && /^local_/.test(chat)) begin(popup, chat);
    } else if (tries--) requestAnimationFrame(look);
  })();
}
document.addEventListener('click', pressed, true);

window.__VenclaveContext = {
  leave: function () {
    document.removeEventListener('click', pressed, true);
    if (open) shut(open);
    style.remove();
    delete window.__VenclaveContext;
  },
};
