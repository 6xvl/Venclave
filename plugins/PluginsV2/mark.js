// The Venclave mark for Claude's pages: the same strokes and moods as installer/mark.go in the source.
// The test there writes sample shapes that this file has to match (see marktest.js next to it in the source).
var VenclaveMark = (function () {
  // angle, length, foot, tip, bend, slant
  var STROKES = [[-43, 47, 2.6, 8.4, 0.7, 1.1], [-22, 38.5, 2, 6, -0.5, -0.9], [-1.5, 31, 1.8, 5.2, 0.3, 0.7], [19.5, 37, 2, 6.4, 0.6, -0.8], [41, 48.5, 2.6, 7.8, -0.8, -1.2]];
  var CURL = 0.5;
  var TAU = Math.PI * 2;

  function posed(open, long) {
    return { s: STROKES.map(function () { return { open: open, long: long, sag: 0 }; }), lean: 0, lift: 0, bad: 0 };
  }
  function rest() { return posed(1, 1); }
  function mix(a, b, s) { return a + (b - a) * s; }
  function smooth(x) { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); }
  function fade(t, over) { return 1 - smooth(t / over); }
  function bump(t, from, over) {
    if (t <= from || t >= from + over) return 0;
    var s = Math.sin((t - from) / over * Math.PI);
    return s * s;
  }
  function spring(x) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    return 1 - Math.exp(-6.2 * x) * Math.cos(x * Math.PI * 2.5) * (1 - x);
  }
  function blend(a, b, s) {
    return {
      s: a.s.map(function (l, i) { var o = b.s[i]; return { open: mix(l.open, o.open, s), long: mix(l.long, o.long, s), sag: mix(l.sag, o.sag, s) }; }),
      lean: mix(a.lean, b.lean, s), lift: mix(a.lift, b.lift, s), bad: mix(a.bad, b.bad, s)
    };
  }
  function each(fn) { var p = rest(); p.s.forEach(function (l, i) { fn(l, i, Math.abs(i - 2) / 2); }); return p; }

  // Each mood: what the mark does t seconds in, and when it ends (0: never).
  var MOODS = {
    rest: [rest, 0.55],
    work: [function (t) {
      t %= 3.05;
      if (t < 0.95) return each(function (l, i) {
        var late = Math.abs(i - 2) * 0.07 + i * 0.018;
        l.open = mix(0.12, 1, spring((t - late) / 0.75));
        l.long = mix(0.5, 1, spring((t - late * 0.6) / 0.75));
      });
      if (t < 2.65) {
        var at = 2 - 3.4 * Math.cos((t - 0.95) / 1.7 * TAU);
        return each(function (l, i) {
          var near = Math.exp(-Math.pow((i - at) / 0.95, 2));
          l.long = 1 - 0.36 * near;
          l.open = 1 + 0.03 * near;
        });
      }
      return blend(rest(), posed(0.12, 0.5), smooth((t - 2.65) / 0.4));
    }, 0],
    ask: [function (t) {
      var p = rest(), up = spring((t - 0.25) / 0.8);
      p.lean = 13 * spring(t / 0.8) - 21 * spring((t - 0.85) / 0.85);
      p.s[3].long += 0.2 * up;
      p.s[1].long -= 0.12 * up;
      p.s[0].long -= 0.08 * up;
      return p;
    }, 1.9],
    no: [function (t) {
      var p = each(function (l) { l.open = 1 - 0.14 * fade(t, 0.9) * smooth(t / 0.1); });
      p.lean = 15 * Math.sin(t * TAU * 2.8) * fade(t, 0.9);
      return p;
    }, 0.9],
    cheer: [function (t) {
      var duck = bump(t, 0, 0.26) + 0.5 * bump(t, 0.68, 0.2), jump = bump(t, 0.2, 0.5) + 0.5 * bump(t, 0.82, 0.4);
      var p = each(function (l, i, side) {
        l.long = 1 + 0.17 * jump - 0.26 * duck;
        l.open = 1 + 0.1 * jump * side - 0.2 * duck;
        l.sag = -10 * jump * side;
      });
      p.lift = 11 * jump - 2 * duck;
      return p;
    }, 1.5],
    sad: [function (t) {
      var p = each(function (l, i, side) {
        var drop = spring((t - 0.45 - 0.07 * side) / 0.9);
        l.sag = (12 + 24 * side) * drop;
        l.open = 1 + 0.12 * side * drop;
        l.long = 1 - (0.24 - 0.02 * side) * drop;
      });
      p.bad = smooth(t / 0.3);
      p.lean = 9 * Math.sin(t * TAU * 4) * fade(t, 0.6);
      return p;
    }, 1.5],
    blink: [function (t) {
      return each(function (l, i) {
        var shut = smooth((t - i * 0.05) / 0.3) - spring((t - 0.4 - i * 0.05) / 0.5);
        l.long = 1 - 0.62 * shut;
        l.open = 1 - 0.1 * shut;
      });
    }, 1],
    poke: [function (t) {
      var live = fade(t, 0.9) * smooth(t / 0.12);
      var p = each(function (l, i) {
        l.open = 1 - 0.2 * bump(t, 0, 0.24) + 0.1 * Math.sin(t * TAU * 4 + i * 2.2) * live;
        l.long = 1 + 0.13 * Math.sin(t * TAU * 3.4 + i * 1.7) * live;
      });
      p.lift = 4 * bump(t, 0.05, 0.3);
      return p;
    }, 0.9],
    sulk: [function (t) {
      var away = blend(rest(), posed(0.3, 0.62), smooth(t / 0.25));
      away.lean = -24 * smooth((t - 0.1) / 0.3);
      return blend(away, rest(), spring((t - 1.75) / 0.8));
    }, 2.6],
    nod: [function (t) {
      var b = bump(t, 0, 0.45), p = each(function (l) { l.long = 1 - 0.13 * b; l.open = 1 + 0.06 * b; });
      p.lift = -1.5 * b;
      return p;
    }, 0.45]
  };

  function feeling(p, f) {
    p.lean += 7 * f.look;
    p.s.forEach(function (l) {
      l.open *= (1 + 0.05 * f.perk) * (1 + 0.1 * f.press);
      l.long *= (1 + 0.07 * f.perk) * (1 - 0.2 * f.press);
    });
    return p;
  }

  function outline(s, y, l, lean) {
    var len = s[1] * l.long, tip = s[3] * (0.8 + 0.2 * l.long), hang = s[0] < 0 ? -l.sag : l.sag;
    function line(along) {
      var a = (s[0] * l.open + lean + hang * Math.pow(Math.max(0, along) / len, 1.5)) * Math.PI / 180;
      return [Math.sin(a) * along, -Math.cos(a) * along];
    }
    function at(along, side) {
      var p = line(along), a = line(along - 0.05), b = line(along + 0.05);
      var dx = b[0] - a[0], dy = b[1] - a[1], n = Math.sqrt(dx * dx + dy * dy);
      return [p[0] - dy / n * side, y + p[1] + dx / n * side];
    }
    var r = tip / 2, mid = mix(s[2], tip, 0.5) / 2, bend = s[4], cut = s[5];
    return [at(-0.6, 0), at(len * 0.5, -mid + bend), at(len - r * 1.5 + cut, -r), at(len - r * 0.3 + cut * 0.6, -r * 0.74),
      at(len, 0), at(len - r * 0.3 - cut * 0.6, r * 0.74), at(len - r * 1.5 - cut, r), at(len * 0.5, mid + bend)];
  }

  function shapes(p) { return STROKES.map(function (s, i) { return outline(s, -p.lift, p.s[i], p.lean); }); }

  function path(points) {
    var n = points.length, d = 'M' + points[0][0].toFixed(2) + ' ' + points[0][1].toFixed(2);
    for (var i = 0; i < n; i++) {
      var a = points[(i + n - 1) % n], b = points[i], c = points[(i + 1) % n], e = points[(i + 2) % n];
      d += 'C' + [b[0] + (c[0] - a[0]) * CURL / 3, b[1] + (c[1] - a[1]) * CURL / 3, c[0] - (e[0] - b[0]) * CURL / 3, c[1] - (e[1] - b[1]) * CURL / 3, c[0], c[1]].map(function (v) { return v.toFixed(2); }).join(' ');
    }
    return d + 'Z';
  }

  // A live mark as an <svg>. It only uses frames while something moves.
  function create(width, folded) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '-40 -44 80 50');
    svg.setAttribute('width', width);
    svg.setAttribute('height', width * 50 / 80);
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('style', 'display:block;overflow:visible;stroke:none');
    var shape = document.createElementNS(ns, 'path');
    svg.appendChild(shape);

    var calm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
    var mood = MOODS.rest, from = folded ? posed(0.12, 0.5) : rest(), since = performance.now() / 1000, last = since, frame = 0, pokes = [];
    var now = { perk: 0, press: 0, look: 0 }, want = { perk: 0, press: 0, look: 0 };

    function pose(at) {
      var t = at - since;
      if (calm.matches) return mood[1] ? mood[0](mood[1]) : rest();
      if (mood[1]) t = Math.min(t, mood[1]);
      return blend(from, mood[0](t), smooth(t / 0.3));
    }
    function draw(at) {
      var p = feeling(pose(at), now);
      shape.setAttribute('d', shapes(p).map(path).join(''));
      shape.setAttribute('style', 'fill:color-mix(in srgb,var(--cds-text-danger,#f49090) ' + Math.round(p.bad * 80) + '%,var(--cds-clay,#d97757))');
    }
    function step() {
      frame = 0;
      var at = performance.now() / 1000, passed = Math.min(at - last, 0.05), far = 0;
      last = at;
      [['perk', 16], ['press', 34], ['look', 7]].forEach(function (k) {
        var goal = calm.matches ? 0 : want[k[0]];
        now[k[0]] = mix(now[k[0]], goal, 1 - Math.exp(-passed * k[1]));
        if (calm.matches || Math.abs(goal - now[k[0]]) < 0.004) now[k[0]] = goal; else far = 1;
      });
      draw(at);
      if (svg.isConnected && !calm.matches && (far || !mood[1] || at - since < mood[1])) wake();
    }
    function wake() { if (!frame) { last = performance.now() / 1000; frame = requestAnimationFrame(step); } }

    draw(since);
    return {
      el: svg,
      wake: wake,
      play: function (name) {
        var at = performance.now() / 1000;
        from = pose(at);
        mood = MOODS[name];
        since = at;
        wake();
      },
      feel: function (name, value) { if (want[name] !== value) { want[name] = value; wake(); } },
      // A click on the mark itself. It likes the first few.
      poke: function () {
        var at = performance.now() / 1000;
        pokes = pokes.filter(function (t) { return at - t < 4; }).concat(at);
        var n = pokes.length;
        if (n >= 6) pokes = [];
        this.play(n >= 6 ? 'sulk' : n === 3 ? 'cheer' : 'poke');
      }
    };
  }

  return { create: create, moods: MOODS, feeling: feeling, shapes: shapes };
})();
