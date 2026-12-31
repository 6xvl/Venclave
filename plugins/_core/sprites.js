const VenclaveSprites = (() => {
  // Everything that is drawn once, at the start: blossoms, buds and petals on one sheet, and the wood of a branch.
  // Kept in the PC's own memory: a picture on the graphics card is empty after the card or its driver was gone.
  const KEPT = { willReadFrequently: true };
  const CELL = 256, COLS = 4, ROWS = 2;
  const PETAL = new Path2D('M0 0C-5-2.4-7.4-8.600-3.300-12C-2.100-12.800-1-12 0-10.700C1-12 2.100-12.800 3.300-12C7.400-8.600 5-2.400 0 0Z');

  function random(seed) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  function petal(c, tones, light, shadow = true) {
    c.save();
    if (shadow) { c.shadowColor = 'rgba(50,10,8,.42)'; c.shadowBlur = 9; c.shadowOffsetY = 3; }
    const g = c.createLinearGradient(0, 0, 0, -12);
    g.addColorStop(0, tones[0]); g.addColorStop(.28, tones[1]); g.addColorStop(.72, tones[2]); g.addColorStop(1, tones[3]);
    c.fillStyle = g; c.fill(PETAL); c.restore();
    c.save(); c.clip(PETAL);
    const side = c.createLinearGradient(-6, 0, 6, 0);   // each petal is a shallow bowl
    side.addColorStop(0, `rgba(255,240,220,${light * .5})`); side.addColorStop(.42, 'rgba(255,240,220,0)'); side.addColorStop(1, `rgba(90,15,10,${.34 - light * .2})`);
    c.fillStyle = side; c.fillRect(-9, -14, 18, 15);
    c.lineWidth = .16; c.strokeStyle = 'rgba(120,28,14,.3)';
    for (const x of [-3.4, -1.8, 0, 1.8, 3.4]) { c.beginPath(); c.moveTo(0, -1); c.quadraticCurveTo(x * .7, -5, x, -10.4); c.stroke(); }
    c.lineWidth = .4; c.strokeStyle = 'rgba(255,236,214,.55)'; c.stroke(PETAL);
    c.restore();
  }

  async function sheet(tones, rest) {
    const map = document.createElement('canvas'); map.width = CELL * COLS; map.height = CELL * ROWS;
    const c = map.getContext('2d', KEPT), rnd = random(5);
    const at = (i, draw) => { c.save(); c.translate((i % COLS + .5) * CELL, (Math.floor(i / COLS) + .5) * CELL); draw(); c.restore(); };
    const blossom = (sx, sy, turn, cup) => {
      c.scale(7.1 * sx, 7.1 * sy); c.rotate(turn);
      for (const i of [0, 2, 4, 1, 3]) { c.save(); c.rotate(i * Math.PI * .4 + (rnd() - .5) * .14); const s = .94 + rnd() * .1; c.scale(s * (1 + cup * .1), s); petal(c, tones, .5 + .5 * Math.cos(i * 1.256 + turn - .6)); c.restore(); }
      const heart = c.createRadialGradient(0, 0, 0, 0, 0, 4.2); heart.addColorStop(0, tones[0]); heart.addColorStop(1, 'rgba(120,20,10,0)'); c.fillStyle = heart; c.beginPath(); c.arc(0, 0, 4.2, 0, 7); c.fill();
      for (let i = 0; i < 17; i++) { const a = i * 2.4, r = 2.6 + (i % 4) * .85, x = Math.cos(a) * r, y = Math.sin(a) * r; c.strokeStyle = 'rgba(255,222,176,.85)'; c.lineWidth = .17; c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(x * .4, y * .6, x, y); c.stroke(); c.fillStyle = i % 3 ? '#ffe9bd' : '#ffc668'; c.beginPath(); c.arc(x, y, .4, 0, 7); c.fill(); }
    };
    await rest(); at(0, () => blossom(1, 1, .2, 0)); await rest(); at(1, () => blossom(1, .74, 1.1, .4)); await rest(); at(2, () => blossom(.78, .95, 2.3, .5)); await rest(); at(3, () => blossom(.96, .9, .8, .2));
    await rest(); at(4, () => { c.scale(7, 7); c.translate(0, 5); for (const [r, s] of [[-.75, .8], [.75, .8], [-.36, .95], [.38, .95], [0, 1]]) { c.save(); c.rotate(r); c.scale(s * .8, s); petal(c, tones, .6); c.restore(); } });
    await rest(); at(5, () => { c.scale(7, 7); c.translate(0, 3.5); for (const [r, s] of [[-.3, .7], [.3, .7], [0, .78]]) { c.save(); c.rotate(r); c.scale(s * .8, s); petal(c, [tones[0], tones[0], tones[1], tones[2]], .4); c.restore(); } });
    await rest(); at(6, () => { c.scale(8.6, 8.6); c.translate(0, 6); petal(c, tones, .7, false); });
    await rest(); at(7, () => { const g = c.createRadialGradient(0, 0, 0, 0, 0, 110); g.addColorStop(0, 'rgba(255,214,150,1)'); g.addColorStop(.5, 'rgba(255,180,110,.75)'); g.addColorStop(.86, 'rgba(255,200,140,.8)'); g.addColorStop(1, 'rgba(255,170,90,0)'); c.fillStyle = g; c.beginPath(); c.arc(0, 0, 110, 0, 7); c.fill(); });
    return map;
  }

  // A branch as tapered limbs, and the places where blossoms sit.
  function grow(seed, x, y, a, w, n, { lift = 0, twigs = .75, rich = 1 } = {}) {
    const r = random(seed), limbs = [], seats = [], span = (p, q) => p + (q - p) * r();
    (function limb(x, y, a, w, n, lift, deep) {
      const line = [[x, y, w]];
      for (let i = 0; i < n; i++) {
        a += span(-.17, .17) + lift; const l = span(22, 33) * (.66 + w / 26);
        x += Math.cos(a) * l; y += Math.sin(a) * l; const now = w * (1 - (i + 1) / (n + .6)); line.push([x, y, now]);
        if (deep < 3 && i > 0 && r() < twigs) limb(x, y, a + (i % 2 ? 1 : -1) * span(.5, 1.05), Math.max(1.5, now * .6), Math.max(2, Math.round(n * span(.26, .46))), lift * -.6, deep + 1);
        if (deep && r() < .5 * rich) seats.push([x + span(-6, 6), y + span(-6, 6), span(.62, .98)]);
      }
      const many = Math.round(span(2.4, 5.4) * rich * (deep ? 1 : .7)), turn = r() * 7;
      for (let k = 0; k < many; k++) { const d = k ? span(12, 20) : 0, t = turn + k * 6.283 / Math.max(1, many - 1); seats.push([x + Math.cos(t) * d, y + Math.sin(t) * d, k ? span(.66, .95) : span(1, 1.22)]); }
      limbs.push(line);
    })(x, y, a, w, n, lift, 0);
    return { limbs, seats };
  }

  function wood(limbs, width, height, scale, tones) {
    const map = document.createElement('canvas'); map.width = width * scale; map.height = height * scale;
    const c = map.getContext('2d', KEPT); c.scale(scale, scale); c.lineCap = c.lineJoin = 'round';
    const pass = (colour, wide, dx, dy) => { c.strokeStyle = colour; for (const l of limbs) for (let i = 1; i < l.length; i++) { const a = l[i - 1], b = l[i]; for (let k = 0; k < 4; k++) { const f = k / 4, g = (k + 1.05) / 4, m = (p, q, s) => p + (q - p) * s, w = m(a[2], b[2], f); c.lineWidth = Math.max(.7, w * wide); c.beginPath(); c.moveTo(m(a[0], b[0], f) + dx * w, m(a[1], b[1], f) + dy * w); c.lineTo(m(a[0], b[0], g) + dx * w, m(a[1], b[1], g) + dy * w); c.stroke(); } } };
    pass(tones[0], 1.08, 0, 0); pass(tones[1], .62, .06, -.14); pass(tones[2], .16, .1, -.33);
    return map;
  }
  // Colours of the page's theme. The two that it doesn't have, for the night sky, are worked out from its glow.
  function palette(from) {
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgb = v => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return Array.from(c.getImageData(0, 0, 1, 1).data).slice(0, 3).map(x => x / 255); };
    const mixed = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k), text = a => `rgb(${a.map(v => Math.round(v * 255))})`;
    const glow = rgb(from.glow), back = rgb(from.back), card = rgb(from.card), day = back[0] + back[1] + back[2] > 1.5 ? 1 : 0;
    const [r, g, b] = glow, M = Math.max(r, g, b), d = M - Math.min(r, g, b), hue = !d ? 15 : 60 * (M === r ? (g - b) / d + 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4), rich = Math.min(1, d * 6), blue = hue > 185 && hue < 250;   // almost grey stays grey, and a blue tree stands under a blue sky
    const turned = (by, s, l) => rgb(`hsl(${(hue + by + 720) % 360} ${s * rich}% ${l}%)`), plum = turned(blue ? 26 : -42, 48, 48), night = turned(blue ? 8 : -118, 46, 42), strong = turned(-2, 84, 56), deep = turned(-10, 72, 26);
    return { glow, back, card, day, plum, night, mixed,
      tones: [mixed(glow, deep, .62), mixed(strong, turned(-4, 78, 49), .25), mixed(strong, turned(6, 100, 70), .62), mixed(glow, turned(14, 100, 90), .86)].map(text),
      bark: [mixed(rgb('#1d0d0c'), glow, .05), mixed(rgb('#4a2419'), glow, .16), mixed(rgb('#b06a48'), glow, .4)].map(text) };
  }

  return { sheet, grow, wood, random, palette, COLS, ROWS, KEPT };
})();
