const TIMER = ['getTimeoutMs', 'startIdleTimeout', 'onTurnComplete', 'onVisibilityChange', 'onQueryInstalled', 'noteUsed', 'isArmed'];
const CARDS = ['hold', 'read', 'respond', 'clear', 'tellChanged'];   // the cards with buttons that Claude's own check leaves out
// A class of Claude's, known by what it can do: its name is another one with every update.
function find(modules, names) {
  for (const m of Object.values(modules)) {
    let all;
    try { all = m.exports; } catch (e) { continue; }
    if (!all || (typeof all !== 'object' && typeof all !== 'function')) continue;
    for (const key of Object.getOwnPropertyNames(all)) {
      let v;
      try { v = all[key]; } catch (e) { continue; }
      if (typeof v === 'function' && v.prototype && names.every(n => typeof v.prototype[n] === 'function')) return v.prototype;
    }
  }
  return null;
}

const timer = require('./point')('idle timer', 'sleeping chats', TIMER);
const cards = require('./point')('pending cards', 'sleeping chats', CARDS);
module.exports = { timer, cards, find: (modules, point) => find(modules, point.texts) };
