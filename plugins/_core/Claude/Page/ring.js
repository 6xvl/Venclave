// For scripts in Claude's page: the ring that shows how much of the usage limit is used. Needs find.js.
var RING = 'button[aria-haspopup="dialog"]', RING_ARC = '[data-ring-arc]';
// Claude's name for it begins with "Usage"; the ring of the context popup has another name.
function isRing(b) { return /^(Plan )?usage\b/i.test(b.getAttribute('aria-label') ?? '') && !!b.querySelector(RING_ARC); }
function rings() { return document.querySelectorAll(RING); }
function ringAround(element) { return element.closest(RING); }
function ringDrawing(b) { return b.querySelector(RING_ARC).closest('svg'); }
// The percent that its name says, or null.
function ringUsed(b) { var said = /(\d+)%/.exec(b.getAttribute('aria-label')); return said ? Math.min(100, +said[1]) : null; }
// One more, for a place where Claude has none. The Limits plugin takes it for Claude's and draws its blossom on it.
function ownRing() {
  var b = document.createElement('button');
  b.type = 'button'; b.setAttribute('data-ven-usage', ''); b.setAttribute('aria-label', 'Usage'); b.setAttribute('aria-haspopup', 'dialog');
  b.innerHTML = '<svg aria-hidden="true"><circle data-ring-arc=""/></svg>';
  return b;
}
function isClaudesRing(b) { return isRing(b) && !b.hasAttribute('data-ven-usage'); }
// The one itself, or for our own another that is Claude's.
function claudesRing(b) { return isClaudesRing(b) ? b : Array.from(rings()).find(isClaudesRing); }
// What any of Claude's rings says: they all tell of the same account.
function claudeUsed() { return Array.from(rings()).filter(isRing).map(ringUsed).find(function (n) { return n !== null; }) ?? null; }
var USAGE_RING = {
  name: 'the usage ring', many: true,
  // Its name without its drawing, or a ring that tells of a reset under another name.
  when: RING + '[aria-label^="Usage:" i], ' + RING + '[aria-label^="Plan usage" i], ' + RING + '[aria-label*="Resets" i]:has(' + RING_ARC + ')',
  ways: [RING],
  right: isClaudesRing,
  without: 'the limits blossom and its popup',
};
