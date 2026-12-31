var CHAT_SOURCE = 'epitaxy-sessions', WINDOW_SOURCE = 'desktop', MENTION_LIST = '[data-cds="MentionDropdown"]', MENTION_ROW = '[role="option"]';
function fiberOf(box) { var key = Object.keys(box).find(function (k) { return k.indexOf('__reactFiber') === 0; }); return key && box[key]; }

function sourcesOf(box) {
  for (var f = fiberOf(box), n = 0; f && n < 40; f = f.return, n++) {
    var props = f.memoizedProps;
    if (props && Array.isArray(props.mentionProviders)) return props.mentionProviders;
  }
  return null;
}

function mentionList() { return document.querySelector(MENTION_LIST); }
function mentionPopup(list) { return list.closest('[data-testid="mention-dropdown"]') || list; }
function mentionRoot(list) { return list.closest('.cds-root[data-cds-portal]'); }
function mentionPortal() { return document.getElementById('portal-root'); }
function mentionClosing(list) { return list.closest('[data-closed],[data-ending-style]'); }
var SOURCES = menuPoint('the sources for @', '[data-session-id] ' + BOX, BOX, 'names after @ and #', sourcesOf);
var MENTIONS = menuPoint('the @ popup', '[data-testid="mention-dropdown"] [role="option"]', MENTION_LIST, 'the panel for @ and #');
