// In Claude's message box, like in Discord: @ for an agent, # for a chat, and / stays Claude's own for skills.
// The box takes its rows from a list of sources, each with the character that opens it. This adds one and changes one there,
// so the menu, the keys and the links are Claude's.
// `safe` are the chats where the names are heard. Others, like one in the cloud, would give the message to Claude.
function pings(agents, safe, check) {
  var MINE = 'ven-agents', known = new Map();

  // A name is only heard at the start of a message, so it is only offered there.
  function atStart(box, query) {
    var at = getSelection(), range = document.createRange();
    if (!at.rangeCount || !box.contains(at.anchorNode)) return false;
    range.selectNodeContents(box);
    range.setEnd(at.anchorNode, at.anchorOffset);
    return range.toString().replace(/[\u200B\uFEFF]/g, '').trim().length <= query.length + 1;
  }

  function agentsFor(box) {
    return {
      id: MINE, insertsPlainText: true,
      fetchOptions: function (query) {
        var typed = query.toLowerCase();
        var chat = messagePane(box);
        if (!chat || safe.indexOf(chat.getAttribute(SESSION)) < 0 || !atStart(box, query)) return [];
        return agents.filter(function (a) { return a.calls.some(function (c) { return c.indexOf(typed) === 0; }); }).map(function (a) {
          return { id: MINE + ':' + a.call, label: a.name, renderedText: '@' + a.call, description: a.about, category: 'Agents', providerId: MINE };
        });
      },
      onSelect: function () { return Promise.resolve(null); }, onDelete: function () {}, getIconHtml: function () {},
    };
  }

  // Claude makes the list again now and then, so it is looked at with every key, before the box sees that.
  function ready(box) {
    var list = sourcesOf(box);
    if (!list) { if (check) check(); return; }
    if (known.has(list)) return;
    var chats = list.findIndex(function (s) { return s.id === CHAT_SOURCE; }), was = list.slice();
    if (chats >= 0) list[chats] = Object.assign({}, list[chats], { trigger: '#', twoWords: true });
    // The open windows of other apps are no one to ping. The source stays, for those that a message already has.
    var windows = list.findIndex(function (s) { return s.id === WINDOW_SOURCE; });
    if (windows >= 0) list[windows] = Object.assign({}, list[windows], { fetchOptions: function () { return []; } });
    list.unshift(agentsFor(box));
    known.forEach(function (_, l) { if (l !== list && !messageBoxes().some(function (b) { return sourcesOf(b) === l; })) known.delete(l); });
    known.set(list, was);
  }

  var heard = function (e) { var box = e.target.closest && e.target.closest(BOX); if (box) ready(box); };
  var events = ['focusin', 'keydown', 'beforeinput'];
  events.forEach(function (n) { document.addEventListener(n, heard, true); });
  messageBoxes().forEach(ready);

  return { leave: function () {
    events.forEach(function (n) { document.removeEventListener(n, heard, true); });
    known.forEach(function (was, list) { list.splice.apply(list, [0, list.length].concat(was)); });
    known.clear();
  } };
}
