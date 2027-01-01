// For scripts in Claude's page: its Context popup. Needs find.js and chatof.js.
var CONTEXT_OPENER = 'button[aria-haspopup="dialog"]', CONTEXT_SUMMARY = '[data-rail-context-summary]';
// What counts a chat again, or null.
function contextApi() { var web = window['claude.web']; return web && web.LocalSessions && web.LocalSessions.getContextUsage ? web.LocalSessions : null; }
function contextOpener(element) { return element.closest(CONTEXT_OPENER); }
// The popup that this button has open, if it is the Context one.
function contextPopup(button) {
  var popup = button.getAttribute('aria-expanded') === 'true' && document.getElementById(button.getAttribute('aria-controls'));
  return popup && popup.querySelector(CONTEXT_SUMMARY) ? popup : null;
}
// Claude's part of the popup: the headline, the meter and the lists. What lies between, the setting for compacting, is not its lists.
function contextParts(popup) {
  var line = popup.querySelector(CONTEXT_SUMMARY), head = line && line.parentElement && line.parentElement.parentElement, box = head && head.parentElement;
  if (!box) return null;
  var last = box.lastElementChild;
  return { line: line, head: head, box: box, lists: last !== head && !last.querySelector('[role="combobox"]') ? last : null };
}
var CONTEXT_POPUP = {
  name: 'the Context popup',
  when: ':root:has(' + OPEN_CHAT + ') ' + CONTEXT_OPENER + '[aria-expanded="true"][aria-label^="Context" i]',
  ways: [function () { return Array.from(document.querySelectorAll(CONTEXT_OPENER + '[aria-expanded="true"]'), contextPopup).filter(Boolean); }],
  right: function (popup) { return !!contextParts(popup) && !!contextApi(); },
  without: 'the short view of what fills a chat',
};
