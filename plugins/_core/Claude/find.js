// For scripts in Claude's page: finds the places in it that plugins need, and tells when one is missing. A place is a point:
//   { name, when, ways, right, without, many }
//   when     a selector for what shows that the point must be there. Without it, a missing point is no fault
//   ways     tried in order: selectors, or functions that give a list       right(found)  says whether it is the one
//   without  what rests while it is missing, for the person                 many          there can be more than one
// findAll(point) looks now. watchPoints(points, changed) looks after each change of the page, and gives a function that ends it.
function findAll(point) {
  for (var i = 0; i < point.ways.length; i++) {
    try {
      var way = point.ways[i], got = typeof way === 'string' ? document.querySelectorAll(way) : way();
      got = Array.from(new Set(got)).filter(function (it) { try { return point.right(it); } catch (e) { return false; } });
      if (got.length === 1 || got.length && point.many) return got;   // of two different ones neither is sure
    } catch (e) {}
  }
  return [];
}

// All plugins in the page share one watch. It goes with the last of them.
function watchPoints(points, changed) {
  var shared = window.__VenclaveClaude || (window.__VenclaveClaude = sharedWatch());
  return shared.join(points, changed);
}

function sharedWatch() {
  var SOON = 250, SURE = 5000;   // an answer changes the page all the time; a page that loads can be slow
  var users = new Set(), before = new Map(), since = new Map(), told = new Set(), reports = [], waiting = [], soon = 0, later = 0;

  function look() {
    clearTimeout(soon); clearTimeout(later); soon = later = 0;
    var found = new Map(), wait = Infinity;
    users.forEach(function (user) {
      user.points.forEach(function (point) {
        if (found.has(point.name)) return;
        var got = findAll(point);
        found.set(point.name, got);
        if (!got.length && !told.has(point.name)) wait = Math.min(wait, missing(point)); else since.delete(point.name);
      });
    });
    users.forEach(function (user) {
      if (user.changed && user.points.some(function (p) { return differs(found.get(p.name), before.get(p.name) || []); })) queueMicrotask(user.changed);
    });
    before = found;
    if (wait < Infinity) later = setTimeout(look, wait + 1);
  }
  function differs(a, b) { return a.length !== b.length || a.some(function (it, i) { return it !== b[i]; }); }

  // Gives how long to wait until it is sure, and tells it then.
  function missing(point) {
    var there = false;
    try { there = !!document.querySelector(point.when); } catch (e) {}
    if (!there) { since.delete(point.name); return Infinity; }
    if (!since.has(point.name)) since.set(point.name, performance.now());
    var left = since.get(point.name) + SURE - performance.now();
    if (left > 0) return left;
    told.add(point.name);
    var report = { point: point.name, without: point.without, page: performance.timeOrigin };
    if (waiting.length) waiting.shift()(report); else reports.push(report);
    return Infinity;
  }

  var observer = new MutationObserver(function () { if (!soon) soon = setTimeout(look, SOON); });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  return {
    join: function (points, changed) {
      var user = { points: points, changed: changed };
      users.add(user);
      if (!soon) soon = setTimeout(look, SOON);
      return function () {
        if (!users.delete(user) || users.size) return;
        observer.disconnect(); clearTimeout(soon); clearTimeout(later);
        waiting.forEach(function (done) { done(null); });
        delete window.__VenclaveClaude;
      };
    },
    // Waits for the next missing point. report.js asks for it.
    next: function () { return reports.length ? Promise.resolve(reports.shift()) : new Promise(function (done) { waiting.push(done); }); },
  };
}
