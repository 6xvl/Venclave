// Every chat that is awake runs a whole Claude Code, 110 to 180 MB of real RAM. Claude can put idle ones to sleep, but has
// that switched off or slow, and never does it on screen. This does it after a few minutes, for all of them. What the chat
// shows stays, and it wakes up with the first key that is typed. Whether a chat may sleep is still Claude's own decision:
// never at work, with something running in the background, with a time to wake up, with a question or a side chat open, or
// under Remote Control. One on screen also stays awake while something is typed.
const { definePlugin } = require('../_api');

const TIMER = ['getTimeoutMs', 'startIdleTimeout', 'onTurnComplete', 'onVisibilityChange', 'onQueryInstalled', 'noteUsed', 'isArmed'];
const CARDS = ['hold', 'read', 'respond', 'clear', 'tellChanged'];   // the cards with buttons that Claude's own check leaves out
const MINUTE = 60 * 1000, LONG = 30 * MINUTE;   // Claude gives more than LONG only to chats that are to stay, like a scheduled one under Remote Control
const TRIES = 24, AGAIN = 5000;
const AS_CHECKED = { unused: true, unusedByTypingPastCap: true, consecutiveDeclinedPauses: 0 };
let active = null;
// Claude's own objects of these classes, kept over a new start of the plugin: they can't be looked up.
const known = globalThis[Symbol.for('venclave.ChatSleep')] ||= new Set();
const stores = globalThis[Symbol.for('venclave.ChatSleep.cards')] ||= new Set();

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

module.exports = definePlugin({
  name: 'ChatSleep',
  description: 'Chats that do nothing give their memory back after a few minutes, also those on screen. They wake up when you type.',
  defaultEnabled: true,
  settings: { minutes: { type: 'number', label: 'Minutes until a chat sleeps', min: 1, max: 15, step: 1, default: 2 } },
  async start(ctx) {
    const turn = active = {};
    // The host starts the plugin anew when the setting changes.
    const limit = (await ctx.venclave.setting('minutes')) * MINUTE;
    if (active !== turn) return;
    if (!(limit > 0)) throw new Error('the minutes could not be read');
    // Claude loads this part when it needs it, which can be after the plugins.
    const modules = ctx.modules || process.mainModule.require('module')._cache;
    let left = TRIES;
    const look = () => {
      const timer = find(modules, TIMER), cards = timer && find(modules, CARDS);
      if (cards) return patch(ctx, turn, timer, cards, limit);
      if (--left) turn.timer = setTimeout(look, AGAIN);
      else ctx.log('Claude puts its chats to sleep in another way now, so nothing is changed');
    };
    look();
  },
  stop() {
    if (active) { clearTimeout(active.timer); if (active.undo) active.undo(); }
    active = null;
  },
});

function patch(ctx, turn, timer, cards, limit) {
  const wrapped = [], configs = new Map();
  let typed = -Infinity;
  const key = (_, input) => { if (input.type === 'keyDown') typed = Date.now(); };
  const { app, webContents } = ctx.electron, listen = (_, w) => w.on('before-input-event', key);
  webContents.getAllWebContents().forEach(w => listen(null, w));
  app.on('web-contents-created', listen);
  // The same class also looks after previews and Cowork.
  const chats = me => me.config && me.config.name === 'session';
  function adopt(me) {
    const { config } = me, was = { arm: config.armOnTurnComplete, end: config.onDisconnect };
    known.add(me);
    configs.set(config, was);
    config.armOnTurnComplete = 'always';
    // Without a reason it is the time that ran out. Not ended: Claude counts anew by itself.
    config.onDisconnect = function (id, reason, ...more) {
      const s = me.getState(id);
      if (reason === undefined && s && s.isTabVisible && Date.now() - typed < limit) return undefined;
      if (reason !== undefined || !s || s.unused) return was.end.call(this, id, reason, ...more);
      for (const store of stores) if (store.read(id) !== undefined) return undefined;
      // Claude looks for open questions and side chats only at one kind of chat, so it is shown this one as that kind.
      // Only its first look, which comes before anything is ended: the chat itself is not changed.
      me.getState = asked => { delete me.getState; return asked === id ? Object.assign(Object.create(s), AS_CHECKED) : me.getState(asked); };
      try { return was.end.call(this, id, reason, ...more); } finally { delete me.getState; }
    };
    // Those that were there before, with another time or none.
    for (const id of me.sessions.keys()) if (config.hasActiveQuery(id)) me.startIdleTimeout(id);
  }
  // Also at work: Claude refuses to end such a chat and counts anew. Guessing it here left chats awake for good.
  const arm = (me, id) => {
    if (!chats(me)) return;
    if (!configs.has(me.config)) adopt(me);
    if (me.config.hasActiveQuery(id) && !me.isArmed(id)) me.startIdleTimeout(id);
  };
  const wrap = (proto, name, make) => { const was = proto[name], now = proto[name] = make(was); wrapped.push({ proto, name, was, now }); };
  for (const name of ['hold', 'read']) wrap(cards, name, was => function (...all) { stores.add(this); return was.apply(this, all); });
  wrap(timer, 'getTimeoutMs', was => function (id) {
    const ms = was.call(this, id);
    return chats(this) && ms <= LONG ? Math.min(ms || limit, limit) : ms;   // 0: Claude's timer is off, for all chats alike
  });
  for (const name of ['noteUsed', 'onTurnComplete', 'onVisibilityChange', 'onQueryInstalled']) wrap(timer, name, was => function (id, ...more) {
    const result = was.call(this, id, ...more);
    guarded(() => arm(this, id));
    return result;
  });
  const guarded = does => { try { does(); } catch (e) { ctx.log('not timed: ' + e.message); } };
  turn.undo = () => {
    for (const { proto, name, was, now } of wrapped) if (proto[name] === now) proto[name] = was;
    for (const [config, was] of configs) { config.armOnTurnComplete = was.arm; config.onDisconnect = was.end; }
    app.removeListener('web-contents-created', listen);
    for (const w of webContents.getAllWebContents()) w.removeListener('before-input-event', key);
  };
  for (const me of known) guarded(() => adopt(me));
}
