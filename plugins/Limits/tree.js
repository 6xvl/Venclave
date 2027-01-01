// The branch of the limits popup. Each AI has a blossom beside its row, and its five petals are what is left: what is used up
// has fallen. Uses the petals and the wood of the panel's tree (VenclaveSprites).
//   const tree = LimitsTree.start(canvas, { rows, tones, bark, moving, settled, bleed })
//     rows      [{ id, y, size, left }] from the top; left 0 to 1, or null for one without a known limit: a closed bud
//     settled   everything is open and fallen already, only the wind is left
//     bleed     how far the canvas reaches out of the popup, for what grows over its edge
//     drop      the same below it: there the falling petals fade away, and then they are not drawn any more
//   tree.set(rows)   other numbers or places; what is open stays open      tree.at(seconds)   one moment, for tests
//   tree.stop()
const LimitsTree = (() => {
  const { sheet, wood, random, KEPT } = VenclaveSprites, CELL = 256, FALL = 2, ease = x => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);

  // One petal, standing on 0,0. Five of them, each in its own light.
  function petals(map, px) {
    return [1.08, 1, .86, .8, .94].map(light => {
      const e = document.createElement('canvas'), k = 46 * px / 103; e.width = 40 * px; e.height = 56 * px;
      const c = e.getContext('2d', KEPT); c.shadowColor = 'rgba(30,4,6,.5)'; c.shadowBlur = 3 * px; c.shadowOffsetY = px; c.filter = `brightness(${light})`;
      c.drawImage(map, 2 * CELL, CELL, CELL, CELL, 20 * px - 128 * k, 51 * px - 179.6 * k, CELL * k, CELL * k);
      return e;
    });
  }

  // The drawn petals of one set of colours stay for the next time.
  let kept = null;
  function drawn(tones, px) {
    const key = tones.join() + px;
    if (kept?.key !== key) kept = { key, made: sheet(tones, () => new Promise(done => setTimeout(done))).then(map => ({ map, leaves: petals(map, px) })) };
    return kept.made;
  }

  function start(canvas, { rows, tones, bark, moving = true, settled = false, bleed = 26, drop = 70 }) {
    const px = Math.min(2, devicePixelRatio || 1), c = canvas.getContext('2d'), X = bleed + 50;
    let W, H, seats = [], frame = 0, began = 0, now = 0, stopped = false, leaves = [], tree, buds, last = 0;

    // One that is new, or whose limit is known only now, opens from that moment on.
    function place(rows) {
      const before = new Map(seats.map(s => [s.id, s]));
      seats = rows.map((row, i) => { const old = before.get(row.id); return { ...row, x: X + (i ? (i % 2 ? -9 : 7) : 0), y: row.y + bleed, turn: .25 + i * .9, since: old && (old.left === null) === (row.left === null) ? old.since : settled ? -99 : now }; });
      W = canvas.clientWidth; H = canvas.clientHeight; canvas.width = W * px; canvas.height = H * px;
    }

    // Up the left side from behind the lower edge, over the corner, and out along the top to a thin tip. A twig to each blossom.
    function branch() {
      const r = random(17);
      const stem = [], foot = [X - 30, H - drop + 8], bend = [X - 38, bleed + 34], tip = [W - bleed - 74, bleed - 13];
      const n = Math.max(6, Math.round((foot[1] - bend[1]) / 17)), m = 15, wide = i => 7.6 * Math.pow(1 - i / (n + m + .6), .8) + .5;
      for (let i = 0; i <= n; i++) stem.push([foot[0] + (bend[0] - foot[0]) * i / n + Math.sin(i * .85) * 3.2, foot[1] + (bend[1] - foot[1]) * i / n, wide(i)]);
      const from = stem[n];
      for (let i = 1; i <= m; i++) { const t = i / m, u = 1 - t, p = [from[0] - 3, bleed - 16], q = [W * .42, bleed + 9];
        stem.push([0, 1].map(k => u * u * u * from[k] + 3 * u * u * t * p[k] + 3 * u * t * t * q[k] + t * t * t * tip[k] + (r() - .5) * 2.2 * u).concat(wide(n + i))); }
      const limbs = [stem], dots = [];
      for (const s of seats) {
        const near = stem.slice(0, n + 1).reduce((a, p) => Math.abs(p[1] - s.y - s.size * .7) < Math.abs(a[1] - s.y - s.size * .7) ? p : a), mid = [(near[0] + s.x) / 2 - 1, near[1] + (s.y - near[1]) * .3 - 3];
        limbs.push([[near[0], near[1], 3], [mid[0], mid[1], 2.4], [s.x, s.y, 2]]);
      }
      for (const [i, side, long] of [[n + 3, -1, 13], [n + 6, 1, 15], [n + 8, -1, 19], [n + 11, 1, 14], [n + 13, -1, 13], [n + 14, 1, 12]]) {   // little twigs with buds
        const p = stem[i], q = stem[i + 1], a = Math.atan2(q[1] - p[1], q[0] - p[0]) + side * .8, e = [p[0] + Math.cos(a) * long, p[1] + Math.sin(a) * long];
        limbs.push([[p[0], p[1], 2.6], [(p[0] + e[0]) / 2 + 1, (p[1] + e[1]) / 2 - 1, 1.9], [e[0], e[1], 1.1]]);
        dots.push([e[0], e[1], a + 1.57, i % 3 ? 5 : 4, i % 3 ? 22 : 30]);
      }
      const map = wood(limbs, W, H, px, bark);
      map.getContext('2d').clearRect(0, H - drop, W, drop);   // it comes from behind the lower edge
      return { map, dots };
    }

    function heart(x, y, s, k) {
      const g = c.createRadialGradient(x, y, 0, x, y, s * .4); g.addColorStop(0, tones[0]); g.addColorStop(1, 'rgba(90,14,10,0)'); c.fillStyle = g; c.beginPath(); c.arc(x, y, s * .4, 0, 7); c.fill();
      c.lineWidth = s * .018;
      for (let i = 0; i < 15; i++) { const a = i * 2.4 + k, d = s * (.2 + (i % 4) * .065), p = x + Math.cos(a) * d, q = y + Math.sin(a) * d; c.strokeStyle = 'rgba(255,222,176,.8)'; c.beginPath(); c.moveTo(x, y); c.lineTo(p, q); c.stroke(); c.fillStyle = i % 3 ? '#ffd98a' : '#fff0c4'; c.beginPath(); c.arc(p, q, s * .034, 0, 7); c.fill(); }
    }
    const one = (i, x, y, a, s, alpha = 1, flat = 1) => { const e = leaves[i], k = s / 46; c.save(); c.globalAlpha = alpha; c.translate(x, y); c.rotate(a); c.scale(k, k * flat); c.drawImage(e, -20, -51, 40, 56); c.restore(); };

    function draw(t) {
      now = t;
      c.setTransform(px, 0, 0, px, 0, 0); c.clearRect(0, 0, W, H);
      c.drawImage(tree.map, 0, 0, W, H);
      const wind = (y, k) => Math.sin(t * .9 + y * .011 + k) * .5 + Math.sin(t * .37 + y * .004) * .5;
      for (const [x, y, a, cell, s] of tree.dots) { c.save(); c.translate(x, y); c.rotate(a + wind(y, x) * .07); c.drawImage(buds, cell % 4 * CELL, CELL, CELL, CELL, -s / 2, -s * .72, s, s); c.restore(); }
      const loose = [];
      seats.forEach((s, n) => {
        const own = t - s.since, on = ease((own - n * .09) / .5), x = s.x, y = s.y, turn = s.turn + wind(y, n) * .05, size = s.size * on;
        if (s.left === null) { c.save(); c.translate(x, y); c.rotate(.5 + wind(y, n) * .06); const d = size * 2.1; c.drawImage(buds, 0, CELL, CELL, CELL, -d / 2, -d * .62, d, d); c.restore(); return; }
        const whole = s.left * 5;
        for (const i of [0, 2, 4, 1, 3]) {
          const order = [0, 1, 2, 3, 4].indexOf(i), part = Math.max(0, Math.min(1, whole - order)), a = turn + i * Math.PI * .4, go = .75 + n * .12 + (4 - order) * .13, f = (own - go) / FALL;
          if (part < .97 && f < 0) one(i, x, y, a, size);          // not fallen yet
          else if (part >= .97) one(i, x, y, a, size);
          else {
            if (part > .04) one(i, x, y, a, size * (1 - (1 - (.42 + .5 * part)) * ease(f * 2)));
            else { c.save(); c.translate(x, y); c.rotate(a); c.fillStyle = tones[0]; c.globalAlpha = .75; c.beginPath(); c.ellipse(0, -size * .2, size * .055, size * .15, 0, 0, 7); c.fill(); c.restore(); }   // the green-red leaf under it
            if (part < .5 && f < 1) loose.push([i, s, n, order, f, a]);
          }
        }
        heart(x, y, size, n);
      });
      for (const [i, s, n, order, f, a] of loose) {   // out of the frame, and gone
        const q = random(n * 31 + order * 7 + 3), side = q(), edge = H - drop, x0 = s.x + Math.sin(a) * s.size * .5, y0 = s.y - Math.cos(a) * s.size * .5;
        const x = x0 + (side - .35) * 70 * f + Math.sin(f * 8 + side * 6) * 13 * f, y = y0 + (H - 6 - y0) * Math.pow(f, 1.7), gone = Math.max(0, Math.min(1, (y - edge) / (drop - 14)));
        if (gone < 1) one(i, x, y, a + Math.sin(f * 7 + side * 5) * 1.1 + f * (side - .5) * 5, s.size * .5 + 5, 1 - gone, .45 + .55 * Math.abs(Math.cos(f * 7 + side * 3)));
      }
    }
    function loop(time) {
      if (stopped) return;
      frame = requestAnimationFrame(loop);
      if (document.hidden) return;
      began ||= time;
      const t = (time - began) / 1000, opening = seats.some((s, n) => t - s.since < 1.4 + n * .12 + FALL);
      if (!opening && time - last < 32) return;   // slow wind needs no more than 30 pictures a second
      last = time; draw(t);
    }
    const show = () => { tree = branch(); if (!moving) draw(now + 99); };
    place(rows);
    const ready = drawn(tones, px).then(made => {
      if (stopped) return;
      buds = made.map; leaves = made.leaves; show();
      if (moving) frame = requestAnimationFrame(loop);
    });
    return {
      ready,
      set(rows) { place(rows); if (tree) { show(); if (moving) draw(now); } },
      at(t) { cancelAnimationFrame(frame); draw(t); },
      stop() { stopped = true; cancelAnimationFrame(frame); },
    };
  }
  return { start, drawn };
})();
