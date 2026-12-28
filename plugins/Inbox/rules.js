// Where a chat is in the inbox: first what waits for the user, then what works, then the rest. The harness has its own
// rules in harness/src/schema/inbox.rs, without 'Needs you' as a shelf.
// `chat` is what Claude's sidebar knows now, `mine` what was done with it here: { pinned, settled, snoozed, back, quiet }.
var InboxRules = (function () {
  var DAY = 24 * 60 * 60 * 1000, STALE = 7 * DAY;   // nobody touched it for this long: it is put away
  var SHELVES = ['Needs you', 'Working', 'Pinned', 'Inbox', 'Snoozed', 'Settled'];

  function sign(chat, mine) {
    if (chat.asks) return 'asks';
    if (chat.works) return 'works';
    if (chat.unread) return chat.failed ? 'failed' : 'done';
    return mine.back && !mine.looked ? 'back' : null;
  }
  function moved(chat, mine) { return Math.max(chat.at, mine.back || 0); }
  // The time a chat is sorted by and shows: since when it is where it is. So nothing jumps while a chat only writes on.
  function time(chat, mine, shelf) {
    if (shelf === 'Working') return chat.began || chat.at;
    if (shelf === 'Settled') return mine.settled || chat.at;
    return shelf === 'Snoozed' ? mine.snoozed : moved(chat, mine);
  }
  function pinned(chat, mine) { return mine.pinned === undefined ? chat.starred : !!mine.pinned; }
  // Who comes first on a shelf, whatever the time: a question before a failure, what is new before what was read.
  var WEIGHT = { asks: 3, failed: 2, done: 1, back: 1 };
  function weight(shelf, chat, mine) { return shelf === 'Needs you' || shelf === 'Inbox' ? WEIGHT[sign(chat, mine)] || 0 : 0; }
  function sort(shelf, chats, mineOf) {
    var at = function (c) { var m = mineOf(c.id); return shelf === 'Pinned' ? m.placed || c.made || 0 : shelf === 'Snoozed' ? -m.snoozed : time(c, m, shelf); };
    return chats.sort(function (a, b) { return weight(shelf, b, mineOf(b.id)) - weight(shelf, a, mineOf(a.id)) || at(b) - at(a) || (a.id < b.id ? -1 : 1); });
  }
  function status(native, chat, fresh) {
    var works = native?.works ?? (chat.works && fresh);
    // `said`: its last answer ended with a question, which only Claude's summary of it knows. Once it works again that is old.
    return { asks: (native?.asks ?? chat.asks) || !works && !!chat.said, works: works };
  }
  function shelf(chat, mine, now) {
    if (chat.works && !chat.asks) return 'Working';
    if (mine.snoozed) return 'Snoozed';
    if (mine.settled) return 'Settled';
    if (chat.asks || chat.unread && chat.failed) return 'Needs you';
    if (pinned(chat, mine)) return 'Pinned';
    return !sign(chat, mine) && now - Math.max(moved(chat, mine), mine.used || 0) > STALE ? 'Settled' : 'Inbox';
  }

  // What the user did. A new object, or the old one if nothing changes.
  function put(chat, mine, what, now, until) {
    var next = Object.assign({}, mine, { touched: now });
    if (what === 'pin') return Object.assign(next, { pinned: true, placed: now, settled: 0, snoozed: 0 });
    if (what === 'unpin') return Object.assign(next, { pinned: false, used: now });
    // Opened from the inbox: it doesn't go away under the mouse because it is old.
    if (what === 'open') return shelf(chat, mine, now) === 'Settled' ? mine : Object.assign(next, { used: now, looked: true });
    // `quiet`: it asked already when it was put off, so only a new question brings it back.
    if (what === 'settle') return chat.works ? mine : Object.assign(next, { settled: now, snoozed: 0, pinned: false, back: 0, quiet: !!chat.asks });
    if (what === 'snooze') return until > now ? Object.assign(next, { snoozed: until, since: now, settled: 0, back: 0, quiet: !!chat.asks }) : mine;
    if (what === 'return') return Object.assign(next, { settled: 0, snoozed: 0, back: now, looked: true });
    return mine;
  }
  // What happened to it meanwhile. A question or a failure doesn't wait, an answer does.
  function live(chat, mine, now) {
    if (Object.keys(mine).length && now - (mine.touched || 0) > DAY) mine = Object.assign({}, mine, { touched: now });
    if (mine.quiet && !chat.asks) mine = Object.assign({}, mine, { quiet: false });
    var again = false;
    if (mine.snoozed) again = mine.snoozed <= now || chat.asks && !mine.quiet || chat.unread && chat.failed && chat.at > mine.since;
    else if (mine.settled) again = chat.works || chat.asks && !mine.quiet || chat.unread && chat.at > mine.settled;
    return again ? Object.assign({}, mine, { settled: 0, snoozed: 0, back: now, looked: false }) : mine;
  }

  // When it can come back, soonest first.
  function naps(now) {
    var hour = 60 * 60 * 1000, morning = function (days) { var d = new Date(now); d.setDate(d.getDate() + days); d.setHours(9, 0, 0, 0); return d.getTime(); };
    var monday = 7 - (new Date(now).getDay() + 6) % 7;
    var all = [['For an hour', now + hour], ['For 3 hours', now + 3 * hour], ['Until tomorrow, 9:00', morning(1)]];
    return monday > 1 ? all.concat([['Until Monday, 9:00', morning(monday)]]) : all;
  }
  function age(then, now) {
    var m = Math.max(0, Math.floor((now - then) / 60000));
    return m < 1 ? 'now' : m < 60 ? m + 'm' : m < 1440 ? Math.floor(m / 60) + 'h' : Math.floor(m / 1440) + 'd';
  }
  return { SHELVES: SHELVES, status: status, sign: sign, shelf: shelf, pinned: pinned, time: time, sort: sort, put: put, live: live, naps: naps, age: age };
})();
if (typeof module !== 'undefined') module.exports = InboxRules;
