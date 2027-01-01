// For scripts in Claude's page: its sidebar, and the chats in it. Needs find.js, and chatof.js to read the chats.
var SIDEBAR = {   // selectors, also for a plugin's own style sheet
  frame: '.dframe-root', side: '.dframe-sidebar', body: '.dframe-sidebar-body', content: '.dframe-content-inner',
  list: '.dframe-nav-scroll', listBox: '.df-nav-scroll-box', ground: '.df-sidebar-ground', lifted: '.df-section-lifted', edge: '.dframe-sidebar-edge-hint',
  bar: '.dframe-chrome-bar', band: '.dframe-chrome-peek-band', switcher: '[data-chrome-switcher]', app: '.df-app-switch',
};
var SWITCH_ICONS = SIDEBAR.bar + ' ' + SIDEBAR.switcher + ' ' + SIDEBAR.app;
function sidebarPart(name) { return document.querySelector(SIDEBAR[name]); }
function sidebarOf(element) { return element.closest(SIDEBAR.side); }
// In the floating one while it is away.
function inShutSidebar(element) { return element.matches(SIDEBAR.frame + '[data-collapsed]:not([data-hovering]) ' + SIDEBAR.side + ' *'); }
// What an own popup needs, for the floating one to stay while the mouse is in it.
function keepsSidebar(popup) { popup.setAttribute('data-peek-owner', ''); }

var SIDEBAR_FRAME = {
  name: 'the sidebar',
  when: '[data-recents-list]',   // Claude's list of chats is inside it
  ways: [SIDEBAR.frame],
  // A small window has the sidebar as a sheet, which is built in another way.
  right: function (root) { return root.hasAttribute('data-phone-sheet') || !!root.querySelector(SIDEBAR.side + ' ' + SIDEBAR.body) && !!root.querySelector(SIDEBAR.content); },
  without: 'the sliding sidebar',
};

// The whole block of Claude's list, next to what else is in the sidebar.
function sidebarList() {
  var e = document.querySelector('[data-recents-list]');
  if (!e) return null;
  var all = e.closest('[data-todays-list]');
  while (all && e.parentElement !== all) e = e.parentElement;
  return e;
}
function isChat(v) { return !!v && typeof v === 'object' && !!v.ref && typeof v.ref === 'object' && 'updatedAtMs' in v && 'title' in v; }
var unreadList = null;
// What Claude's list was given to draw: its chats, and what opens one. Null without a way to open them.
function sidebarChats(list) {
  unreadList = list;
  var from = list.querySelector('[data-row-key]') || list.querySelector('[data-recents-list]') || list;
  var found = new Map(), opens = null, way = shownWay(from);
  for (var f = way && way[way.length - 1]; f; f = f.return) {
    var p = f.memoizedProps;
    if (!p || typeof p !== 'object') continue;
    for (var k in p) {
      if (Array.isArray(p[k]) && isChat(p[k][0])) p[k].forEach(function (c) { if (isChat(c) && !found.has(c.ref.id)) found.set(c.ref.id, c); });
    }
    if (found.size && typeof p.onOpen === 'function') opens = p.onOpen;
  }
  if (!found.size || !opens) return null;
  unreadList = null;
  return { chats: Array.from(found.values()), open: opens };
}
// Claude's own row of a chat, and where on it a press begins.
function sidebarRow(list, id) {
  var row = Array.from(list.querySelectorAll('[data-row-key]')).find(function (n) { return n.dataset.rowKey.endsWith(':' + id); });
  return row && { row: row, main: row.querySelector('[data-row-main-button]') || row };
}
var SIDEBAR_CHATS = {
  name: 'the chats in the sidebar',
  when: SIDEBAR.side + ' [data-row-key*=":local_"]',
  // Not read here: that costs too much for each look. sidebarChats() remembers a list it could not read.
  ways: [function () { var list = sidebarList(); return list && list !== unreadList ? [list] : []; }],
  right: function () { return true; },
  without: 'the inbox',
};

function artifactsButton() {
  return Array.from(document.querySelectorAll('button[data-row-main-button]')).find(function (b) { return /Artifacts/.test(b.textContent || ''); });
}

function findPluginsRow(KEY) {
  var buttons = document.querySelectorAll('button, a, [role=button]');
  for (var i = 0; i < buttons.length; i++) {
    var b = buttons[i];
    var text = (b.textContent || '').replace(/\s+/g, ' ').trim();
    if (!/^Plugins/.test(text) || text.length >= 20 || b.closest('[' + KEY + '], #venclave, [role=dialog]')) continue;   // Claude's settings have a Plugins row too
    var row = b.closest('li') || b.parentElement;
    if (row) return row;
  }
  return null;
}
