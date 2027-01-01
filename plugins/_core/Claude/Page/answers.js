// Claude's answers in a chat: their rows, their time and where each begins. For scripts in Claude's page. The points need find.js.
var ANSWER_ROW = '[data-testid="assistant-message"][data-turn-key]';
var ANSWER_ACTIONS = '[data-testid="message-actions"]';
// The buttons of the last answer can stand below all rows. Those of older ones are drawn when the mouse is on them.
var ANSWER_TAIL = '[data-testid="transcript-tail-actions"]';
// While it runs an answer shows its time in its status, and when it is done how long ago that was, beside its buttons.
var ANSWER_AGE = ANSWER_ACTIONS + ' time', ANSWER_AGED = ANSWER_ROW + ' ' + ANSWER_AGE + ', ' + ANSWER_TAIL + ' ' + ANSWER_AGE;
var ANSWER_TIMES = ANSWER_ROW + ' [data-cds="TurnStatus"][data-state="busy"], ' + ANSWER_AGED;
// The key of the answer that a time or a status belongs to. Below the rows only React knows it. Needs chatof.js.
function answerOf(line) {
  var row = line.closest(ANSWER_ROW);
  if (row) return row.dataset.turnKey;
  var holds = (shownWay(line) || []).reverse().find(function (at) { return at.memoizedProps && at.memoizedProps.turn && typeof at.memoizedProps.turn.key === 'string'; });
  return holds ? holds.memoizedProps.turn.key : null;
}
var ANSWER_START = '[role="article"]>[data-epitaxy-entry]:has(>[data-row-gap="own"])', ANSWER_PART = '>[data-row-gap]';

function runningTime(status) {
  return Array.from(status.querySelectorAll('[data-cds-row] span > span')).find(function (e) {
    return e.childElementCount === 0 && /^(?:\d+h\s*)?(?:\d+m\s*)?\d+s$|^\d+m$/.test(e.textContent.trim());
  });
}
// The answers whose message has an id that begins like this.
function answersBy(id) { return '[data-epitaxy-entry^="' + id + '"]'; }

function answerPoint(name, without, when, way) { return { name: name, without: without, when: when, ways: [way], many: true, right: function () { return true; } }; }
var ANSWERED = '.dframe-pane ' + ANSWER_ACTIONS;
var ANSWER_ROWS = answerPoint('the answers of a chat', 'what each answer cost', ANSWERED, ANSWER_ROW);
var ANSWER_AGES = answerPoint('the time of an answer', 'what each answer cost', [ANSWER_ROW, ANSWER_TAIL].map(function (at) { return at + ' ' + ANSWER_ACTIONS + ':not([data-deferred]) button'; }).join(', '), ANSWER_AGED);
var ANSWER_STARTS = answerPoint('the start of an answer', 'who answers, shown by Themes', ANSWERED, ANSWER_START);
