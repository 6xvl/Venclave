// Runs in Claude's page. It reads the chats from what Claude's own sidebar was given to draw, shows them as an inbox in the
// same place, and opens them the way the sidebar does. Claude's list stays as it is underneath and is only out of sight.
var before = window.__VenclaveInbox;
if (before) before.leave();

var ID = 'venclave-inbox', FOLDED = { Snoozed: true, Settled: true };
var liveRows = Object.create(null);
var PAUSE = 2000, runs = new Map(), known = new Set(), pause = 0;
var SILENT = 24 * 60 * 60 * 1000;   // Claude says "running" forever of a chat that never began; real work is heard of
var SIGNS = { asks: 'Needs you', works: 'Working', failed: 'Failed', done: 'Completed', back: 'Back' };
var ICONS = {
  pin: ['M12 17v5', 'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z'],
  clock: ['M12 6v6l4 2', 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0'],
  check: ['M20 6 9 17l-5-5'],
  back: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  list: ['M3 12h18', 'M3 6h18', 'M3 18h18'],
  inbox: ['M22 12h-6l-2 3h-4l-2-3H2', 'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11'],
  arrow: ['m9 18 6-6-6-6'],
  chat: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'],
};
var CSS = `
  #${ID}{--i-text:var(--cds-text-primary,#eee);--i-dim:var(--cds-text-secondary,#999);--i-over:var(--cds-fill-ghost-hover,#ffffff12);--i-accent:var(--cds-fill-accent,#257de0);--i-ink:var(--cds-fill-brand,var(--cds-fill-accent,#c6613f));display:block;padding:4px 0 16px;font-size:13px;line-height:1.4;color:var(--i-text)}
  #${ID}[data-on]+*{display:none!important}
  #${ID} button{font:inherit;color:inherit;background:none;border:0;padding:0;margin:0;cursor:pointer;text-align:start}
  #${ID} button:focus-visible{outline:2px solid var(--i-accent);outline-offset:-2px}
  #${ID} svg{display:block;flex:none}
  #${ID} .i-head{display:flex;align-items:center;gap:4px;width:100%;height:28px;margin-top:8px;padding:0 8px;border-radius:6px;font-size:11px;font-weight:600;color:var(--i-dim)}
  #${ID} .i-head:hover{color:var(--i-text)}
  #${ID} .i-head svg{transition:transform .15s}
  #${ID} .i-head[aria-expanded=true] svg{transform:rotate(90deg)}
  #${ID} .i-head>span:last-child{margin-inline-start:auto;font-weight:400;opacity:.75}
  #${ID} .i-top{display:flex;align-items:center;padding:0 2px 0 8px;height:30px;font-size:12px;color:var(--i-dim)}
  #${ID} .i-top>span{flex:1}
  #${ID} .i-empty{padding:4px 8px 10px;font-size:12px;color:var(--i-dim)}
  #${ID} .i-chat{position:relative;margin-bottom:2px;border-radius:8px}
  #${ID} .i-chat:hover,#${ID} .i-chat:focus-within{background:var(--i-over)}
  #${ID} .i-chat[data-here]{background:var(--cds-fill-ghost-selected,#ffffff1f)}
  #${ID} .i-open{display:flex;align-items:center;gap:10px;width:100%;padding:7px 8px;border-radius:8px}
  #${ID} .i-text{flex:1;min-width:0}
  #${ID} .i-line{display:flex;align-items:center;gap:8px;min-width:0;height:18px}
  #${ID} .i-name,#${ID} .i-says{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #${ID} .i-name{font-weight:500}
  #${ID} [data-new] .i-name{font-weight:600}
  #${ID} .i-more{gap:0;margin-top:1px;font-size:12px;color:var(--i-dim)}
  /* The tile in front: the model that wrote last, how many there were, and a ring while it works. */
  #${ID} .i-models{position:relative;display:grid;place-items:center;flex:none;width:24px;height:24px;border-radius:7px;background:var(--cds-fill-ghost-hover,#ffffff12);color:var(--i-dim)}
  #${ID} .i-models:has(i){background:color-mix(in srgb,var(--i-ink) 20%,transparent)}
  #${ID} .i-models>i{width:14px;height:14px;background:color-mix(in srgb,var(--i-ink) 75%,var(--i-text));mask:var(--i-model) center/contain no-repeat}
  #${ID} .i-models>b{position:absolute;inset-inline-end:-4px;bottom:-4px;min-width:14px;height:14px;padding:0 3px;border-radius:7px;background:var(--i-ink);color:${inkOn('var(--i-ink)')};font-size:9px;font-weight:600;line-height:14px;text-align:center}
  #${ID} [data-works] .i-models::after{content:"";position:absolute;inset:-3px;border:1.5px solid var(--i-ink);border-radius:10px;animation:i-pulse 1.6s ease-in-out infinite}
  #${ID} .i-when{flex:none;font-size:11px;font-variant-numeric:tabular-nums;color:var(--i-dim)}
  #${ID} .i-sign{flex:none}
  #${ID} .i-sign:not(:empty,.i-done)+.i-says:not(:empty)::before{content:"·";margin:0 5px;color:var(--i-dim)}
  #${ID} .i-asks,#${ID} .i-failed,#${ID} .i-back{font-weight:500}
  #${ID} .i-asks{color:var(--cds-text-warning,#e0a030)} #${ID} .i-failed{color:var(--cds-text-danger,#f0716a)} #${ID} .i-back{color:var(--cds-text-accent,var(--i-accent))}
  /* Done and not looked at yet: a dot at the end. Its word is there for screen readers. */
  #${ID} .i-done{order:1;width:7px;height:7px;margin-inline-start:8px;border-radius:50%;background:var(--cds-text-accent,var(--i-accent));font-size:0}
  @keyframes i-pulse{50%{opacity:.3}}
  #${ID} .i-do{position:absolute;top:4px;inset-inline-end:4px;display:flex;opacity:0;pointer-events:none}
  #${ID} .i-chat:hover .i-do,#${ID} .i-chat:focus-within .i-do{opacity:1;pointer-events:auto}
  #${ID} .i-chat:hover .i-when,#${ID} .i-chat:focus-within .i-when{visibility:hidden;min-width:40px}
  #${ID} .i-act{display:grid;place-items:center;width:22px;height:24px;border-radius:6px;color:var(--i-dim)}
  #${ID} .i-act:hover{background:var(--i-over);color:var(--i-text)}
  #${ID}-menu{position:fixed;margin:0;inset:auto;min-width:190px;padding:5px;border:0;border-radius:12px;background:var(--cds-surface-popover,#303030);color:var(--cds-text-primary,#eee);box-shadow:inset 0 0 0 1px var(--cds-border,#ffffff1f),0 12px 32px rgba(0,0,0,.35);font-size:13px}
  #${ID}-menu button{display:block;width:100%;padding:7px 10px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;text-align:start;cursor:pointer}
  #${ID}-menu button:hover,#${ID}-menu button:focus-visible{background:var(--cds-fill-ghost-hover,#ffffff12);outline:0}
  #${ID}-menu p{margin:6px 10px 2px;font-size:12px;color:var(--cds-text-secondary,#999)}
  @media (prefers-reduced-motion:reduce){#${ID} [data-works] .i-models::after{animation:none}}
`;

var kept = { on: true, chats: {}, folded: FOLDED }, ready = false, tell = null, dirty = false;
var box = null, items = new Map(), chats = [], open = null, order = '', held = false, later = 0, wake = 0, watched = null, over = false;

function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
function icon(name, size) {
  var ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg');
  Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }).forEach(function (a) { s.setAttribute(a[0], a[1]); });
  ICONS[name].forEach(function (d) { var p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); s.appendChild(p); });
  return s;
}
function set(e, text) { if (e.textContent !== text) e.textContent = text; }

// ---- What Claude's sidebar was given to draw

function isChat(v) { return !!v && typeof v === 'object' && !!v.ref && typeof v.ref === 'object' && 'updatedAtMs' in v && 'title' in v; }
function fiberOf(e) { for (var k in e) if (k.indexOf('__reactFiber$') === 0) return e[k]; return null; }
// React keeps two versions of everything; an element can point at the old one. This goes down from the top to the one shown.
function shown(fiber) {
  if (!fiber) return null;
  var path = [], at = fiber;
  for (; at; at = at.return) path.push(at);
  var top = path.pop();
  at = top.stateNode && top.stateNode.current || top;
  while (path.length) {
    var want = path.pop(), next = at.child;
    while (next && next !== want && next !== want.alternate) next = next.sibling;
    if (!next) return null;
    at = next;
  }
  return at;
}
function nativeList() {
  var e = document.querySelector('[data-recents-list]');
  if (!e) return null;
  // The whole block that belongs to it, next to what else is in the sidebar.
  var all = e.closest('[data-todays-list]');
  while (all && e.parentElement !== all) e = e.parentElement;
  return e;
}
function readChats(list) {
  var from = list.querySelector('[data-row-key]') || list.querySelector('[data-recents-list]') || list;
  var found = new Map(), opens = null;
  for (var f = shown(fiberOf(from)); f; f = f.return) {
    var p = f.memoizedProps;
    if (!p || typeof p !== 'object') continue;
    for (var k in p) {
      if (Array.isArray(p[k]) && isChat(p[k][0])) p[k].forEach(function (c) { if (isChat(c) && !found.has(c.ref.id)) found.set(c.ref.id, c); });
    }
    if (found.size && typeof p.onOpen === 'function') opens = p.onOpen;
  }
  if (!found.size || !opens) return null;   // without a way to open them, Claude's own list stays
  open = opens;
  return Array.from(found.values()).filter(function (c) { return !(c.source && c.source.data && c.source.data.isArchived); }).map(function (c) {
    var d = c.source && c.source.data || {}, last = d.postTurnSummary || {};
    var at = Math.max(c.updatedAtMs || 0, d.lastWorkAtMs || 0);
    var status = InboxRules.status(Object.hasOwn(liveRows, c.ref.id) ? liveRows[c.ref.id] : null, {
      asks: c.pendingPermissions > 0 || !!c.hasPendingApproval || c.liveStatus === 'awaiting',
      said: !!c.isUnread && ['blocked', 'need_input'].includes(last.status_category),
      works: c.isRunning || d.hasBackgroundActivity && d.goesOnByItself,
    }, Date.now() - at < SILENT);
    var began = since(c.ref.id, at, status.works);
    return {
      id: c.ref.id, ref: c.ref, title: c.title || 'New chat', at: d.lastWorkAtMs || c.updatedAtMs, made: c.createdAtMs, starred: !!c.isStarred,
      asks: status.asks,
      works: !!began, began: began, failed: !!c.hasError || last.status_category === 'failed', unread: !!c.isUnread, place: placeOf(d), detail: text(last.status_detail), wants: text(last.needs_action),
    };
  });
}
// Since when it works, or 0. Between two turns it is idle for a moment, or waits for what it started itself: both are
// still work. Every window finds this out by itself, so that two of them never correct each other.
function since(id, at, working) {
  var now = Date.now(), run = runs.get(id);
  if (working) {
    if (!run) runs.set(id, run = { began: known.has(id) ? now : at || now });
    run.idle = 0;
  } else if (run) {
    run.idle = run.idle || now;
    if (now - run.idle >= PAUSE) { runs.delete(id); run = null; }
    else { clearTimeout(pause); pause = setTimeout(refresh, PAUSE); }
  }
  known.add(id);
  return run ? run.began : 0;
}
function text(v) { return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''; }
function placeOf(d) {
  var name = String(d.repoInfo && d.repoInfo.name || String(d.cwd || '').split(/[\\/]/).filter(Boolean).pop() || '');
  return /^(No folder$|scratch-\d)/.test(name) ? '' : name;   // Claude's own words for a chat without one
}

// The second line is never empty: the folder and where the chat stands, or else when it began. What Claude wrote about the
// last turn is old while the next one runs.
function saysOf(c, sign) {
  var stands = c.works ? '' : sign === 'asks' ? c.wants : c.detail;
  return [c.place, stands].filter(Boolean).join(' · ') || (sign && sign !== 'done' || !c.made ? '' : 'Started ' + new Date(c.made).toLocaleDateString([], { day: 'numeric', month: 'short' }));
}

// ---- What was done with them here

function mineOf(id) { return kept.chats[id] || {}; }
function keep() { dirty = true; if (tell) { var t = tell; tell = null; dirty = false; t(JSON.stringify(kept)); } }
function put(chat, what, until) {
  var now = Date.now(), old = mineOf(chat.id), next = InboxRules.put(chat, old, what, now, until);
  if (next === old) return;
  var away = (what === 'settle' || what === 'snooze') && isHere(chat), after = away ? neighbour(chat.id) : null;
  kept.chats[chat.id] = next;
  keep();
  draw();
  if (after) go(after);
}
// The one below it in the inbox, else the one above.
function neighbour(id) {
  var now = Date.now(), shelf = chats.some(function (c) { return c.id === id && (c.asks || c.unread && c.failed); }) ? 'Needs you' : 'Inbox';
  var all = sorted(shelf, now, id); if (shelf !== 'Inbox') all = all.concat(sorted('Inbox', now));
  var at = all.findIndex(function (c) { return c.id === id; });
  return all[at + 1] || all[at - 1] || null;
}
function sorted(shelf, now, also) {
  var all = chats.filter(function (c) { return c.id === also || InboxRules.shelf(c, mineOf(c.id), now) === shelf; });
  return InboxRules.sort(shelf, all, mineOf);
}
function isHere(chat) { return location.pathname.split('/').indexOf(chat.id) >= 0; }
function go(chat, event) {
  put(chat, 'open');
  if (open) open(chat.ref, null, event);
  soon();
}

// ---- Drawing: rows stay the same elements, so that a click or the focus isn't lost when something changes

function act(name, icons, label) {
  var b = el('button', 'i-act');
  b.type = 'button'; b.title = label; b.setAttribute('aria-label', label); b.dataset.act = name;
  b.appendChild(icon(icons, 14));
  return b;
}
var modelRows = Object.create(null), modelLogos = {}, modelClaude = '', logoRetry = 0, logoWait = 0;
function findModelLogo() {
  if (modelClaude || logoWait || typeof claudeLogo !== 'function') return;
  var wait = Math.max(0, logoRetry - Date.now());
  logoWait = setTimeout(function () {
    logoRetry = Date.now() + 60000;
    Promise.resolve().then(claudeLogo).then(function (d) {
      if (d && ready) { modelClaude = logoOf(d); soon(); }
    }).catch(function () {}).finally(function () {
      logoWait = 0;
      if (ready && !modelClaude && Object.values(modelRows).some(function (ms) { return ms.some(function (m) { return m.key === 'claude'; }); })) findModelLogo();
    });
  }, wait);
}
function fillModels(stack, models) {
  if ((models || []).some(function (m) { return m.key === 'claude'; })) findModelLogo();
  models = (models || []).filter(function (m) { return m.key === 'claude' ? modelClaude : modelLogos[m.key]; });
  var label = models.map(function (m, i) { return i === 0 ? m.name + ' (' + m.model + ')' : m.name; }).join(', ');
  if (stack.firstChild && stack.title === label) return;
  stack.title = label;
  if (label) stack.setAttribute('aria-label', label); else stack.removeAttribute('aria-label');
  if (!models.length) { stack.replaceChildren(icon('chat', 13)); return; }
  var mark = el('i');
  mark.style.setProperty('--i-model', models[0].key === 'claude' ? modelClaude : modelLogos[models[0].key]);
  stack.replaceChildren(mark);
  if (models.length > 1) stack.append(el('b', '', String(models.length)));
}
function row(id) {
  var r = el('div', 'i-chat'), main = el('button', 'i-open'), text = el('span', 'i-text'), one = el('span', 'i-line'), two = el('span', 'i-line i-more');
  r.dataset.chat = id;
  main.type = 'button'; main.dataset.act = 'open';
  r.name = el('span', 'i-name'); r.when = el('span', 'i-when'); r.says = el('span', 'i-says'); r.sign = el('span', 'i-sign'); r.acts = el('div', 'i-do');
  r.models = el('span', 'i-models'); r.models.setAttribute('role', 'img');
  one.append(r.name, r.when); two.append(r.sign, r.says); text.append(one, two); main.append(r.models, text); r.append(main, r.acts);
  return r;
}
function fill(r, c, shelf, now) {
  var mine = mineOf(c.id), sign = InboxRules.sign(c, mine), away = shelf === 'Snoozed' || shelf === 'Settled';
  set(r.name, c.title); r.name.title = c.title;
  set(r.says, saysOf(c, sign)); r.says.title = r.says.textContent;
  fillModels(r.models, Object.hasOwn(modelRows, c.id) ? modelRows[c.id] : []);
  set(r.when, mine.snoozed ? 'in ' + InboxRules.age(now, mine.snoozed + 59999) : InboxRules.age(InboxRules.time(c, mine, shelf), now));
  set(r.sign, sign ? SIGNS[sign] : ''); r.sign.className = 'i-sign' + (sign ? ' i-' + sign : '');
  r.toggleAttribute('data-new', !!sign && sign !== 'works'); r.toggleAttribute('data-works', sign === 'works');
  r.toggleAttribute('data-here', isHere(c));
  var kind = away ? 'away' : c.works ? 'works' : 'here';
  if (r.kind === kind) return;
  r.kind = kind;
  r.acts.replaceChildren.apply(r.acts, away ? [act('return', 'back', 'Back to the inbox')]
    : [act('later', 'clock', 'Snooze')].concat(c.works ? [] : [act('settle', 'check', 'Settle')]));
}
// What moves by itself waits while the mouse moves over the list, so that no row goes away under a click. What the user does shows at once.
var aimed = 0, aiming = 0, AIM = 1500;
function aim() { aimed = Date.now(); }
function rest() { aimed = 0; if (aiming) { clearTimeout(aiming); aiming = 0; soon(); } }
function draw(byItself) {
  if (!box || !ready) return;
  if (held) { over = byItself && over !== 'now' ? 'later' : 'now'; return; }
  over = false;
  box.toggleAttribute('data-on', !!kept.on && !!chats.length);
  var now = Date.now(), all = [], key = [];
  var top = items.get('top') || el('div', 'i-top');
  if (!items.has('top')) { top.append(el('span'), act('switch', 'list', "Show Claude's own list")); items.set('top', top); }
  var on = box.hasAttribute('data-on'), sw = top.lastChild;
  set(top.firstChild, on ? 'Chats' : 'Inbox');
  if (top.on !== on) { top.on = on; sw.title = on ? "Show Claude's own list" : 'Show the inbox'; sw.setAttribute('aria-label', sw.title); sw.replaceChildren(icon(on ? 'list' : 'inbox', 14)); }
  all.push(top); key.push('top' + on);
  if (on) InboxRules.SHELVES.forEach(function (shelf) {
    var here = sorted(shelf, now), folded = !!kept.folded[shelf];
    if (!here.length && (shelf !== 'Inbox' || key.indexOf('Needs you') > 0)) return;
    var h = items.get('#' + shelf);
    if (!h) {
      h = el('button', 'i-head'); h.type = 'button'; h.dataset.act = 'fold'; h.dataset.shelf = shelf;
      h.append(el('span', '', shelf), icon('arrow', 12), el('span')); items.set('#' + shelf, h);
    }
    h.setAttribute('aria-expanded', String(!folded));
    set(h.lastChild, here.length ? String(here.length) : '');
    all.push(h); key.push(shelf);
    if (folded) return;
    if (!here.length) {
      var none = items.get('none') || el('div', 'i-empty', 'Nothing is waiting for you.');
      items.set('none', none); all.push(none); key.push('none');
    }
    here.forEach(function (c) {
      var r = items.get(c.id);
      if (!r) items.set(c.id, r = row(c.id));
      fill(r, c, shelf, now);
      all.push(r); key.push(c.id);
    });
  });
  key = key.join(' ');
  var left = aimed + AIM - now;
  if (byItself && on && key !== order && left > 0 && box.childElementCount) {
    clearTimeout(aiming); aiming = setTimeout(function () { aiming = 0; refresh(); }, left);
  } else if (key !== order || box.childElementCount !== all.length) {
    order = key;
    var active = document.activeElement;
    box.replaceChildren.apply(box, all);
    if (active !== document.activeElement && box.contains(active)) active.focus({ preventScroll: true });
  }
  // The next one to come back.
  clearTimeout(wake);
  var next = chats.map(function (c) { return mineOf(c.id).snoozed; }).filter(Boolean).sort(function (a, b) { return a - b; })[0];
  wake = setTimeout(refresh, Math.min(30000, next ? Math.max(200, next - now) : 30000));
}

function refresh() {
  later = 0;
  if (!ready) return;
  var list = nativeList();
  if (!list) { chats = []; open = null; draw(); return; }
  if (!box) { box = el('div'); box.id = ID; listen(box); }
  if (box.nextElementSibling !== list) list.before(box);
  if (watched !== list) { watched = list; claude.disconnect(); claude.observe(list, { childList: true, subtree: true, attributes: true, characterData: true }); }
  var found = null;
  try { found = readChats(list); } catch (e) { console.error('[Inbox] ' + e.message); }   // another shape after an update
  if (found) {
    chats = found;
    var now = Date.now(), changed = false;
    chats.forEach(function (c) {
      var old = mineOf(c.id), next = InboxRules.live(c, old, now);
      if (next !== old) { kept.chats[c.id] = next; changed = true; }
      if (isHere(c) && next.back && !next.looked && document.hasFocus()) { kept.chats[c.id] = Object.assign({}, next, { looked: true }); changed = true; }
    });
    if (changed) keep();
  } else { chats = []; open = null; }
  draw(true);
}
function soon() { if (!later) later = setTimeout(refresh, 120); }

// ---- Clicks

function closeMenu() { var m = document.getElementById(ID + '-menu'); if (m) m.remove(); }
function menu(chat, x, y, whole) {
  closeMenu();
  var m = el('div'), mine = mineOf(chat.id), shelf = InboxRules.shelf(chat, mine, Date.now());
  m.id = ID + '-menu'; m.popover = 'auto'; m.setAttribute('role', 'menu');
  var add = function (text, what, until) {
    var b = el('button', '', text); b.type = 'button'; b.setAttribute('role', 'menuitem');
    b.addEventListener('click', function () { closeMenu(); put(chat, what, until); });
    m.appendChild(b);
  };
  var away = shelf === 'Snoozed' || shelf === 'Settled', pinned = !away && InboxRules.pinned(chat, mine);
  if (whole) add(pinned ? 'Unpin' : 'Pin', pinned ? 'unpin' : 'pin');
  if (whole && away) add('Back to the inbox', 'return');
  else {
    if (whole && !chat.works) add('Settle', 'settle');
    if (whole) m.appendChild(el('p', '', 'Snooze'));
    InboxRules.naps(Date.now()).forEach(function (n) { add(n[0], 'snooze', n[1]); });
  }
  m.addEventListener('keydown', function (e) {
    var all = Array.from(m.querySelectorAll('button')), at = all.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(at + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus(); }
    if (e.key !== 'Tab') e.stopPropagation();   // Escape closes the menu, and is nothing for Claude
  });
  m.addEventListener('toggle', function (e) { if (e.newState === 'closed') m.remove(); });
  document.body.appendChild(m);
  m.showPopover();
  var r = m.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  m.style.top = Math.max(8, y + r.height > innerHeight - 8 ? y - r.height : y) + 'px';
  m.querySelector('button').focus();
}
function listen(b) {
  ['pointermove', 'wheel'].forEach(function (n) { b.addEventListener(n, aim, { passive: true }); });
  b.addEventListener('pointerleave', rest);
  b.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]'), r = e.target.closest('[data-chat]');
    if (!t) return;
    e.stopPropagation();
    var chat = r && chats.find(function (c) { return c.id === r.dataset.chat; }), what = t.dataset.act;
    if (what === 'fold') { kept.folded = Object.assign({}, kept.folded); kept.folded[t.dataset.shelf] = !kept.folded[t.dataset.shelf]; keep(); draw(); }
    else if (what === 'switch') { kept.on = !box.hasAttribute('data-on'); keep(); draw(); }
    else if (!chat) return;
    else if (what === 'open') go(chat, e);
    else if (what === 'later') { var at = t.getBoundingClientRect(); menu(chat, at.left, at.bottom + 4, false); }
    else put(chat, what);
  });
  b.addEventListener('contextmenu', function (e) {
    var r = e.target.closest('[data-chat]'), chat = r && chats.find(function (c) { return c.id === r.dataset.chat; });
    if (!chat) return;
    e.preventDefault(); e.stopPropagation();
    menu(chat, e.clientX, e.clientY, true);
  });
  b.addEventListener('pointerdown', function (e) {
    held = true;
    var r = e.target.closest('.i-open') && e.target.closest('[data-chat]');
    press = r && e.button === 0 && e.isPrimary && e.pointerType !== 'touch' ? { row: r, x: e.clientX, y: e.clientY, event: e } : null;
  });
  b.addEventListener('click', function (e) { if (drag) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
}

// ---- Dragging, into a split for example. Claude does it: its own row, out of sight, is laid under the mouse and gets the press.

var press = null, drag = null, LAID = ['display', 'position', 'left', 'top', 'width', 'opacity', 'pointer-events'];
function pointer(type, target, at, from) {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: at.x, clientY: at.y, pointerId: from.pointerId, pointerType: from.pointerType, isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1 }));
}
function unlay() { if (drag) { clearTimeout(drag.timer); LAID.forEach(function (k) { drag.list.style.removeProperty(k); }); drag = null; } }
function move(e) {
  if (!press || !e.isTrusted) return;
  if (!(e.buttons & 1)) { press = null; return; }
  if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) return;
  var p = press, key = ':' + p.row.dataset.chat;
  press = null; unlay();
  var own = watched && Array.from(watched.querySelectorAll('[data-row-key]')).find(function (n) { return n.dataset.rowKey.endsWith(key); });
  if (!own) return;   // Claude's list doesn't hold it, in a folded group for example
  var at = p.row.getBoundingClientRect(), lay = function (k, v) { watched.style.setProperty(k, v, 'important'); };
  drag = { list: watched, id: p.row.dataset.chat, x: p.x, y: p.y, timer: 0 };
  [['display', 'block'], ['position', 'fixed'], ['left', at.left + 'px'], ['top', '0px'], ['width', at.width + 'px'], ['opacity', '0'], ['pointer-events', 'none']].forEach(function (a) { lay(a[0], a[1]); });
  lay('top', at.top - own.getBoundingClientRect().top + 'px');
  pointer('pointerdown', own.querySelector('[data-row-main-button]') || own, p, p.event);
}
function release(e) {
  if (!e.isTrusted) return;
  press = null;
  setTimeout(function () { held = false; if (over) draw(over === 'later'); }, 0);
  if (!drag) return;
  // Over the sidebar are Claude's rows and groups that nobody sees: back to where it began, so that nothing is moved there.
  var side = box && box.closest('.dframe-sidebar'), r = side && side.getBoundingClientRect();
  if (e.type === 'pointerup' && r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
    e.stopImmediatePropagation();
    var under = document.elementFromPoint(drag.x, drag.y) || document.body;
    pointer('pointermove', under, drag, e); pointer('pointerup', under, drag, e);
  } else if (e.type === 'pointerup') {
    var chat = chats.find(function (c) { return c.id === drag.id; });
    if (chat) put(chat, 'open');
  }
  drag.timer = setTimeout(unlay, 60);
}

var claude = new MutationObserver(soon);
// Claude can build its sidebar anew, or later.
var sidebar = new MutationObserver(function () { if (!box || !box.isConnected || !watched || !watched.isConnected) soon(); });
var style = el('style', '', CSS);
document.head.appendChild(style);
sidebar.observe(document.body, { childList: true, subtree: true });
['pointerup', 'pointercancel'].forEach(function (n) { window.addEventListener(n, release, true); });
window.addEventListener('pointermove', move, true);
window.addEventListener('focus', soon);
if (window.navigation) navigation.addEventListener('currententrychange', soon);

window.__VenclaveInbox = {
  load: function (data) { if (data) kept = { on: data.on !== false, chats: data.chats || {}, folded: data.folded || FOLDED }; ready = true; soon(); },
  update: function (models, live) { liveRows = live; window.__VenclaveInbox.models(models); },
  modelIds: function () { return box?.hasAttribute('data-on') ? chats.map(function (c) { return c.id; }) : []; },
  modelAssets: function (logos) { modelLogos = logos; soon(); },
  models: function (rows, logos) {
    if (logos) modelLogos = logos;
    modelRows = rows;
    soon();
  },
  // Answers when there is something to keep.
  next: function () { return new Promise(function (done) { tell = done; if (dirty) keep(); }); },
  leave: function () {
    claude.disconnect(); sidebar.disconnect(); clearTimeout(later); clearTimeout(logoWait); clearTimeout(wake); clearTimeout(pause); clearTimeout(aiming); unlay(); window.removeEventListener('pointermove', move, true); ready = false;
    ['pointerup', 'pointercancel'].forEach(function (n) { window.removeEventListener(n, release, true); });
    window.removeEventListener('focus', soon);
    if (window.navigation) navigation.removeEventListener('currententrychange', soon);
    closeMenu(); style.remove(); if (box) box.remove(); box = null;
    if (tell) tell(null);
    delete window.__VenclaveInbox;
  },
};
