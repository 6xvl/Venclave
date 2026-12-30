// Puts the providers' models into the list Claude's model picker reads. MODELS, PROVIDERS, TOP, AGENTS, SENDERS and SAFE come from index.js.
var SURFACES = ['ccd', 'cc', 'code'], KEY = 'current_account', MOST = 3;
var ROOM = 25;   // with more models Claude shows one long list with a search field instead of its menu
var wanted = '';   // the one that must have room, because it is being picked
var writing = false, client = null, leave = [], timer = null, menu = null, box = null, own = new WeakMap(), list = [], nativeModels = null;   // own: what Claude had, by what it has now

function findClient() {
  var isRoot = function (k) { return k.indexOf('__reactContainer$') === 0; };
  var root = Array.from(document.body ? document.body.children : []).concat([document]).find(function (e) { return Object.keys(e).some(isRoot); });
  if (!root) return null;
  var fiber = root[Object.keys(root).find(isRoot)];
  for (var left = [fiber.stateNode && fiber.stateNode.current || fiber], n = 0; left.length && n < 4000; n++) {
    var at = left.pop(), c = at.memoizedProps && at.memoizedProps.client;
    if (c && typeof c.getQueryCache === 'function') return c;
    if (at.sibling) left.push(at.sibling);
    if (at.child) left.push(at.child);
  }
  return null;
}

function entry(like, m) {
  if (m.native) {
    var label = [like.name, like.short_name].find(function (n) { return n && n !== m.native && !/^claude-/i.test(n); }) ||
      m.native.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/(\d)-(\d)/g, '$1.$2').replace(/-/g, ' ').replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); });
    var button = label + ' · ' + m.provider;
    return Object.assign({}, like, { id: m.id, name: button, short_name: button, venLabel: label, venNative: m.native, venProvider: m.provider });
  }
  var made = Object.assign({}, like, { id: m.id, name: m.name, short_name: m.name, description: m.provider, venProvider: m.provider, venTag: m.version, venNote: m.note, venRoom: m.room, venOwn: m.own, venGone: m.gone });
  delete made.safeguard_fallback_notices;
  if (like.thinking && like.thinking.effort_options) {
    made.thinking = { type: 'effort', description: 'Higher effort thinks longer.', effort_options: like.thinking.effort_options
      .filter(function (o) { return o.id !== 'ultracode'; }).map(function (o) { return { id: o.id, name: o.name }; }) };
  }
  return made;
}

// The most used first and in the menu itself, the rest behind their provider.
function arranged(given) {
  // The client can still hold ours from before a reload of this plugin.
  var models = given.filter(function (m) { return !m.venProvider; });
  // One that Claude has turned off stays where Claude has it. One of ours that is gone is only a name for the chats still on it.
  var off = function (m) { return m.section === 'deprecated' || m.disabled; };
  // The same for a model on a further Claude account that Claude itself has turned off.
  var native = function (m) { return models.find(function (c) { return c.id === m.native; }); };
  var on = function (m) { return !m.gone && (!m.native || !!native(m) && !off(native(m))); };
  var gone = MODELS.filter(function (m) { return !on(m); }).map(function (m) { return Object.assign(entry(native(m) || Object.assign({}, given[0], m.native ? { name: '', short_name: '' } : {}), m), { section: 'deprecated' }); });
  var all = models.filter(function (m) { return !off(m); }).concat(MODELS.filter(function (m) { return on(m) && !models.some(function (c) { return c.id === m.id; }); }).map(function (m) { return entry(native(m) || models[0], m); }));
  var used = TOP.concat(models.filter(function (m) { return m.section === 'main'; }).map(function (m) { return m.id; }));
  var top = used.filter(function (id, i) { return used.indexOf(id) === i && all.some(function (m) { return m.id === id; }); }).slice(0, MOST);
  var place = function (m) { return Object.assign({}, m, top.indexOf(m.id) >= 0 ? { section: 'main' } : { section: 'overflow', quick_select: false }); };
  var sorted = top.map(function (id) { return all.find(function (m) { return m.id === id; }); }).concat(all.filter(function (m) { return top.indexOf(m.id) < 0; }));
  var placed = sorted.map(place), mine = function (m) { return MODELS.some(function (o) { return o.id === m.id; }); };
  // When there is no room for all, some of ours wait outside, from the end of the list. Claude doesn't show "deprecated"
  // ones, but still knows their names.
  var spare = placed.filter(function (m) { return m.section === 'overflow' && mine(m) && m.id !== wanted; }).reverse();
  var out = spare.slice(0, Math.max(0, placed.length - ROOM));
  return placed.map(function (m) { return out.indexOf(m) < 0 ? m : Object.assign({}, m, { section: 'deprecated', venWaits: true }); }).concat(models.filter(off), gone);
}

// The same data back when there is nothing to change, so this doesn't answer itself.
function changed(data, add) {
  if (!data || !Array.isArray(data.model_selector_config)) return data;
  if (own.has(data)) return add ? data : own.get(data);
  if (!add) return data;
  var next = Object.assign({}, data, { model_selector_config: data.model_selector_config.map(function (s) {
    return SURFACES.indexOf(s.id) < 0 || !s.models.length ? s : Object.assign({}, s, { models: arranged(s.models) });
  }) });
  own.set(next, data);
  var shown = next.model_selector_config.find(function (s) { return s.id === 'ccd'; });
  if (shown) list = shown.models;
  var native = data.model_selector_config.find(function (s) { return s.id === 'ccd'; });
  if (native) {
    var offered = native.models.filter(function (m) { return !m.venProvider && !m.disabled && m.section !== 'deprecated'; });
    var main = offered.find(function (m) { return m.section === 'main'; }) || offered[0];
    nativeModels = main ? { model: main.id, models: offered.map(function (m) { return m.id; }) } : null;
  }
  return next;
}

// Every write goes through here. The client tells of it while it still writes, and that must not start another one.
function put(q, next) {
  writing = true;
  try { client.setQueryData(q.queryKey, next, { updatedAt: q.state.dataUpdatedAt }); } finally { writing = false; }
  // The client can keep parts of the old data in a copy of its own.
  if (own.has(next) && q.state.data !== next) own.set(q.state.data, own.get(next));
}

function apply(add) {
  client.getQueryCache().getAll().forEach(function (q) {
    var data = q.state.data, next = q.queryKey[0] === KEY ? changed(data, add) : data;
    if (next !== data) put(q, next);
  });
}

// Lets one in that waits outside. Says whether the menu gets another row by that.
function bring(id) {
  if (!list.some(function (m) { return m.venWaits && m.id === id; })) return false;
  wanted = id;
  client.getQueryCache().getAll().forEach(function (q) {
    var had = q.queryKey[0] === KEY && own.get(q.state.data);
    if (had) put(q, changed(had, true));
  });
  return true;
}

// What the menu wants to know. index.js takes the questions with `next` and answers with `load` and `room`.
var questions = [], waiting = null, open = null, rooms = {};
function hand() { if (waiting && questions.length) { waiting(questions.shift()); waiting = null; } }
function ask(question) { questions.push(question); hand(); }
function askChat(id, then) { open = { id: id, then: then, chat: null }; ask({ chat: id }); }

function begin(tries) {
  client = findClient();
  if (!client) { if (tries) timer = setTimeout(begin, 500, tries - 1); return; }
  apply(true);
  menu = modelMenu(PROVIDERS);
  leave = [menu.watch({ models: function () { return list; }, bring: bring, pick: function (id, model) { ask({ pick: model, chat: id }); }, chat: askChat, rooms: rooms, want: function (ids) { ask({ models: ids }); } }), client.getQueryCache().subscribe(function (e) { if (!writing && e.type === 'updated' && e.query.queryKey[0] === KEY) apply(true); })];
}

if (window.__VenclaveProviders) window.__VenclaveProviders.leave();
box = pings(AGENTS, SAFE);   // after the old one has put Claude's lists back
var panel = pingPanel(AGENTS, SENDERS), slash = slashMenu();
var faces = document.createElement('style');   // for Themes, which shows who answers
faces.textContent = SENDERS.map(function (s) { return '[data-epitaxy-entry^="msg_ven_' + s.id + '_"]{--ven-who:' + JSON.stringify(s.name) + (s.logo ? ';--ven-logo:url("' + s.logo + '");--ven-logo-dark:url("' + s.logo.replace(/%23fff/g, '%23000') + '");--ven-mark:""' : ';--ven-logo:linear-gradient(#0000,#0000);--ven-logo-dark:var(--ven-logo);--ven-mark:' + JSON.stringify(s.name.charAt(0))) + '}'; }).join('\n');
document.head.appendChild(faces);
window.__VenclaveProviders = {
  nativeModels: function () { return nativeModels; },
  next: function () { return new Promise(function (r) { waiting = r; hand(); }); },
  load: function (id, chat) { if (open && open.id === id) open.then(open.chat = chat); },
  room: function (model, room) { rooms[model] = room; if (open) open.then(open.chat); },
  leave: function () { if (waiting) waiting(null); clearTimeout(timer); box.leave(); panel.leave(); slash.leave(); faces.remove(); leave.forEach(function (f) { f(); }); if (menu) menu.leave(); if (client) apply(false); delete window.__VenclaveProviders; },
};
begin(120);
