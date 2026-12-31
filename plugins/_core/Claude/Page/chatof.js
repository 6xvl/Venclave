// For scripts in Claude's page: the chat an element belongs to. React keeps an old and a new copy of everything, and only the
// way down from the top is sure to be the new one: the old one can still name the chat that was there before.
function chatOf(element) {
  var key = Object.keys(element).find(function (k) { return k.indexOf('__reactFiber$') === 0; });
  if (!key) return null;
  var way = [], id = null;
  for (var f = element[key]; f; f = f.return) way.push(f);
  var at = way.pop();
  at = at && at.stateNode && at.stateNode.current;
  while (at && way.length) {
    var want = way.pop(), next = at.child;
    while (next && next !== want && next !== want.alternate) next = next.sibling;
    if (!next) return null;
    at = next;
    var ref = at.memoizedProps && at.memoizedProps.sessionRef;
    if (ref && typeof ref.id === 'string') id = ref.id;
  }
  return id;
}

// The message box of an open chat shows that there is one, whatever became of the rest. A chat not begun yet is 'new'.
var OPEN_CHAT = '.dframe-pane .epitaxy-prompt[data-session-id]:not([data-session-id=""],[data-session-id="new"])';
var CHAT_OF = {
  name: 'the chat of an element', many: true,
  when: OPEN_CHAT,
  ways: [function () { return Array.from(document.querySelectorAll(OPEN_CHAT), chatOf); }],
  right: function (id) { return !!id; },
  without: 'what Venclave shows for each chat',
};
