// Every notice there is, who waits for its answer, and which are on screen. index.js shows them.
// It lives as long as Claude runs, so nothing is lost while this folder or a page is loaded anew.
const check = require('./shape');

const VISIBLE = 3, AT_ONCE = 5, A_MINUTE = 20;   // the last two for each plugin
const STATE = Symbol.for('venclave.notices');
const state = () => globalThis[STATE] || (globalThis[STATE] = { list: [], last: 0, left: null, calls: new Map(), draw() {} });

function holdBack(s, gate) {
  const calls = (s.calls.get(gate.name) || []).filter(t => Date.now() - t < 60000);
  s.calls.set(gate.name, calls);
  if (calls.length >= A_MINUTE) throw new Error(`notice: a plugin can call this ${A_MINUTE} times a minute`);
  return calls;
}

// Without a gate it is Venclave that speaks. Only Venclave's own parts can also give:
//   slot   a name for one notice that changes: a new one takes the place of the old, also right after its answer
//   mood   what the mark does (mark.js)         stays   a note that doesn't leave by itself
function show(given, { gate = null, answered = () => {}, slot = '', mood = '', stays = false } = {}) {
  const s = state(), what = check(given), key = JSON.stringify(what);
  const calls = gate && holdBack(s, gate);
  const same = !slot && s.list.find(n => n.gate === gate && !n.slot && n.key === key);
  if (same) { same.count++; same.answered = answered; }   // one notice, one answer: the latest caller gets it
  else {
    if (gate && s.list.filter(n => n.gate === gate).length >= AT_ONCE) throw new Error(`notice: a plugin can have ${AT_ONCE} at a time`);
    const old = slot ? s.list.findIndex(n => n.slot === slot) : -1;
    const n = { ...what, id: ++s.last, gate, key, slot, mood, stays, count: 1, answered, place: 0 };
    if (old >= 0) n.place = s.list[old].place; else if (slot && s.left && s.left.slot === slot) n.place = s.left.place;
    if (old < 0) s.list.push(n); else s.list[old] = n;
  }
  if (calls) calls.push(Date.now());
  s.draw();
}

// What is on screen stays there; free places go to questions and problems first. Without a free one they send the newest
// note back into the line.
function visible() {
  const s = state(), waiting = s.list.filter(n => !n.place).sort((a, b) => (a.type === 'note') - (b.type === 'note'));
  const notes = s.list.filter(n => n.place && n.type === 'note').sort((a, b) => a.place - b.place);
  let free = VISIBLE - (s.list.length - waiting.length);
  s.left = null;
  for (const n of waiting) {
    if (free > 0) free--;
    else if (n.type !== 'note' && notes.length) notes.pop().place = 0;
    else break;
    n.place = ++s.last;
  }
  return s.list.filter(n => n.place).sort((a, b) => a.place - b.place)
    .map(({ id, type, title, text, buttons, count, slot, mood, stays, gate }) => ({ id, type, title, text, buttons, count, slot, mood, stays, from: gate && gate.name }));
}

// Each is answered once: with the text of a button, or "closed". A note has no answer.
function answer(id, button) {
  const s = state(), n = s.list.find(x => x.id === id);
  if (!n || button !== 'closed' && !n.buttons.includes(button)) return;
  s.list.splice(s.list.indexOf(n), 1);
  s.left = n;
  s.draw();
  if (n.type !== 'note') { try { n.answered(button); } catch (e) {} }
}

function leave(gate) { for (const n of state().list.filter(x => x.gate === gate)) answer(n.id, 'closed'); }
function drop(slot) { const s = state(); s.list = s.list.filter(n => n.slot !== slot); s.draw(); }
function watch(draw) { state().draw = draw; }

module.exports = { show, visible, answer, leave, drop, watch };
