// For scripts in Claude's page: finds the places in it that plugins need, and tells when one is missing. A place is a point:
//   { name, when, ways, right, without, many, tell }
//   when     a selector for what shows that the point must be there. Without it, a missing point is no fault
//   ways     tried in order: selectors, or functions that give a list       right(found)  says whether it is the one
//   without  what rests while it is missing, for the person                 many          there can be more than one
//   tell     the person gets a notice, not only the log: only for a point whose `when` is sure
// findAll(point) looks now. watchPoints(points, changed) looks after each change of the page, and gives a function that ends it.
// With `quiet` the page is not watched for these points: the caller says when, with that function's .look().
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

// All plugins in the page share one observer. Everything else is each one's own, and ends when it leaves.
var OWNER = window.__VenclaveOwner; delete window.__VenclaveOwner;   // set in front of this script, so that its listener finds it

function watchPoints(points, changed, quiet) {
  var shared = window.__VenclaveClaude || (window.__VenclaveClaude = sharedWatch());
  return shared.join(points, changed, quiet, OWNER);
}

function sharedWatch() {
  var SOON = 250, SURE = 5000;   // an answer changes the page all the time; a page that loads can be slow
  var users = new Set(), watching = false;
  var observer = new MutationObserver(function () { users.forEach(function (user) { if (!user.quiet) user.look(); }); });
  function watch() {
    var wanted = Array.from(users).some(function (user) { return !user.quiet; });
    if (wanted === watching) return;
    watching = wanted;
    if (wanted) observer.observe(document.documentElement, { childList: true, subtree: true }); else observer.disconnect();
  }

  function join(points, changed, quiet, owner) {
    var before = [], since = new Map(), reports = [], waiting = null, soon = 0, later = 0;
    function look() { if (!soon) soon = setTimeout(now, SOON); }
    function now() {
      clearTimeout(soon); clearTimeout(later); soon = later = 0;
      var wait = Infinity, found = [];
      points.forEach(function (point) {
        var got = findAll(point);
        found = found.concat(got);
        if (got.length) since.delete(point); else wait = Math.min(wait, missing(point));
      });
      if (changed && (found.length !== before.length || found.some(function (it, i) { return it !== before[i]; }))) queueMicrotask(changed);
      before = found;
      if (wait < Infinity) later = setTimeout(now, wait + 1);
    }
    // Gives how long to wait until it is sure, and tells it then.
    function missing(point) {
      var from = since.get(point), there = false;
      if (from === Infinity) return Infinity;   // told
      try { there = !!document.querySelector(point.when); } catch (e) {}
      if (!there) { since.delete(point); return Infinity; }
      if (from === undefined) since.set(point, from = performance.now());
      var left = from + SURE - performance.now();
      if (left > 0) return left;
      since.set(point, Infinity);
      reports.push({ point: point.name, without: point.without, tell: point.tell, page: performance.timeOrigin });
      give();
      return Infinity;
    }
    function hand(what) { if (waiting) waiting(what); waiting = null; }
    function give() { if (waiting && reports.length) hand(reports.shift()); }

    var user = { quiet: quiet, owner: owner, look: look, next: function () { hand(null); return new Promise(function (done) { waiting = done; give(); }); } };
    users.add(user);
    watch();
    if (!quiet) look();
    function leave() {
      if (!users.delete(user)) return;
      clearTimeout(soon); clearTimeout(later); hand(null);
      watch();
      if (!users.size) delete window.__VenclaveClaude;
    }
    leave.look = look;
    return leave;
  }
  // Waits for the next missing point of this owner. report.js asks for it.
  function next(owner) {
    var user = Array.from(users).reverse().find(function (u) { return u.owner === owner; });
    return user && user.next();
  }
  return { join: join, next: next };
}
