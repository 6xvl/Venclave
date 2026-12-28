// Runs in Claude's page: the button, and what it says while a chat waits.
if (window.__VenclaveReload) window.__VenclaveReload.leave();

var ROUND = 'ArrowClockwise', CHECK = 'Check';
var WHY = { answer: 'Reloads after this answer', background: 'Waits for a background task', loop: 'Waits for a loop in this chat', other: 'Waits until this chat is free' };
var states = new Map(), whys = new Map(), asked = [], waiting = null;
var button = titleButton({
  name: 'reload',
  shows: function (id) { return /^local_/.test(id); },
  press: function (id) {
    if (waiting) { waiting(id); waiting = null; } else asked.push(id);
  },
  looks: function (id) {
    var now = states.get(id);
    if (now === 'waits') return { label: 'Reloads as soon as this chat is free. Press to call it off.', icon: ROUND, busy: true, text: WHY[whys.get(id)] };
    if (now === 'failed') return { label: 'This chat could not be reloaded. The log says why.', icon: ROUND, text: 'Not reloaded' };
    return now === 'done' ? { label: 'Reloaded', icon: CHECK, text: 'Reloaded' } : { label: 'Reload this chat: new plugins and agents, same conversation', icon: ROUND };
  },
});

window.__VenclaveReload = {
  // Waits until a button is pressed and gives the chat.
  next: function () { return asked.length ? Promise.resolve(asked.shift()) : new Promise(function (r) { waiting = r; }); },
  show: function (id, state, why) {
    states.set(id, state);
    whys.set(id, why);
    button.look();
    if (state === 'done' || state === 'failed') setTimeout(function () { if (states.get(id) === state) { states.set(id, ''); button.look(); } }, 2500);
  },
  leave: function () { if (waiting) waiting(null); button.leave(); delete window.__VenclaveReload; },
};
