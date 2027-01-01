// For scripts in Claude's page: which chat something belongs to.
// The React parts that are shown, from the top down to an element's own, or null. React keeps an old and a new copy of
// everything, and only the way down from the top is sure to be the new one.
function shownWay(element) {
  var key = Object.keys(element).find(function (k) { return k.indexOf('__reactFiber$') === 0; });
  if (!key) return null;
  var way = [];
  for (var f = element[key]; f; f = f.return) way.push(f);
  var at = way.pop();
  at = at && at.stateNode && at.stateNode.current || at;
  var down = [at];
  while (at && way.length) {
    var want = way.pop(), next = at.child;
    while (next && next !== want && next !== want.alternate) next = next.sibling;
    if (!next) return null;
    down.push(at = next);
  }
  return down;
}

// The chat an element belongs to. An old copy can still name the chat that was there before.
function chatOf(element) {
  var id = null;
  (shownWay(element) || []).slice(1).forEach(function (at) {
    var ref = at.memoizedProps && at.memoizedProps.sessionRef;
    if (ref && typeof ref.id === 'string') id = ref.id;
  });
  return id;
}
// The chat that the window's address names, and whether it names this one.
function addressChat() { var named = /\/(local_[\w-]+)/.exec(location.pathname); return named ? named[1] : ''; }
function inAddress(id) { return location.pathname.split('/').indexOf(id) >= 0; }

// The message box of an open chat shows that there is one, whatever became of the rest. A chat not begun yet is 'new'.
var OPEN_CHAT = '.dframe-pane .epitaxy-prompt[data-session-id]:not([data-session-id=""],[data-session-id="new"])';
var CHAT_OF = {
  name: 'the chat of an element', many: true,
  when: OPEN_CHAT,
  ways: [function () { return Array.from(document.querySelectorAll(OPEN_CHAT), chatOf); }],
  right: function (id) { return !!id; },
  without: 'what Venclave shows for each chat',
};
