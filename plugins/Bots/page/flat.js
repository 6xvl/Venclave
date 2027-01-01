// The same spirit with a plain brush, for a PC or a moment without a graphics card. It takes the same bones as the drawn one,
// so he blinks, looks and hops here too. Lengths are those of the rig: his feet stand at -.73, his head ends at .69.
function flatSpirit(c, size, n, colours, t) {
  const css = (v, a = 1) => `rgba(${v.map(x => Math.round(Math.max(0, Math.min(1, x)) * 255))},${a})`, mix = (a, b, k) => a.map((x, i) => x + (b[i] - x) * k);
  const { col, deep, leaf } = colours, WHITE = [1, 1, 1], ink = css(mix(deep.map(x => x * .2), [.06, .035, .085], .7)), unit = size * .3225, breath = Math.sin(t * 1.7) * .008;
  const oval = (x, y, rx, ry, fill) => { c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, 7); c.fillStyle = fill; c.fill(); };
  const glow = (x, y, r, from, to, at = 0) => { const g = c.createRadialGradient(x, y, at, x, y, r); g.addColorStop(0, from); g.addColorStop(1, to); return g; };
  const line = (width, colour, draw) => { c.beginPath(); draw(); c.lineWidth = width; c.lineCap = 'round'; c.strokeStyle = colour; c.stroke(); };

  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, size, size);
  c.setTransform(unit, 0, 0, -unit, size / 2, size * .492);
  c.fillStyle = glow(0, -.08, 1.45, css(mix(col, deep, .25), .3 * n.light), css(mix(col, deep, .25), 0)); c.fillRect(-1.6, -1.6, 3.2, 3.2);
  c.save(); c.translate(0, -.8); c.scale(1, .16); oval(0, 0, .62, .62, glow(0, 0, .62, 'rgba(0,0,0,.45)', 'rgba(0,0,0,0)')); c.restore();

  c.translate(0, n.high - .73); c.rotate(-n.lean); c.scale(1 + n.squash * .5, 1 - n.squash + breath); c.translate(0, .73);
  const head = () => { c.translate(0, -.1); c.rotate(-n.roll * .8); c.translate(-Math.sin(n.yaw) * .04, .1); };

  const skin = c.createLinearGradient(-.4, .7, .35, -.75); skin.addColorStop(0, css(mix(col, WHITE, .5))); skin.addColorStop(.5, css(mix(col, WHITE, .16))); skin.addColorStop(1, css(mix(col, deep, .45)));
  for (const [side, raise, reach] of [[-1, n.armL, n.reachL], [1, n.armR, n.reachR]]) {
    c.save(); c.scale(side, 1); c.translate(.4, -.17); c.rotate(-.55 + raise); const tip = .29 + reach * .13; c.beginPath(); c.moveTo(-.12, .27); c.bezierCurveTo(.02, .14, tip - .1, .1, tip, .055); c.bezierCurveTo(tip + .06, .02, tip + .05, -.075, tip - .04, -.085); c.bezierCurveTo(tip - .14, -.1, .02, -.12, -.12, -.24); c.fillStyle = skin; c.fill(); c.restore();
  }
  const body = new Path2D(); body.moveTo(0, .69);
  for (const s of [1, -1]) {
    const go = s > 0 ? [[.34, .69, .46, .42, .54, .12], [.62, -.12, .66, -.4, .41, -.58], [.43, -.78, .1, -.74, 0, -.675]] : [[-.1, -.74, -.43, -.78, -.41, -.58], [-.66, -.4, -.62, -.12, -.54, .12], [-.46, .42, -.34, .69, 0, .69]];
    for (const p of go) body.bezierCurveTo(...p);
  }
  c.fillStyle = skin; c.fill(body); c.save(); c.clip(body);
  oval(-.16, .3, .6, .6, glow(-.16, .3, .6, css(mix(col, WHITE, .75), .5), css(col, 0)));
  for (const x of [-.22, .22]) oval(x, -.62, .15, .08, glow(x, -.62, .15, css(mix(col, WHITE, .6), .6), css(col, 0)));
  c.lineWidth = .05; c.strokeStyle = css(mix(col, WHITE, .5), .35); c.stroke(body); c.restore();

  c.save(); head();
  c.save(); c.translate(.08, .68); c.rotate(-n.swing[0] * 1.3 - .1);
  c.beginPath(); c.moveTo(-.2, .02); c.quadraticCurveTo(-.4, .06, -.46, .24); c.quadraticCurveTo(-.3, .2, -.2, .02); c.fillStyle = css(leaf); c.fill();
  for (const [turn, long, wide, k] of [[1.35, .34, .14, .3], [-1.6, .3, .13, .3], [-1.02, .38, .15, .5], [.62, .24, .14, .45], [-.22, .35, .17, .65]]) {
    c.save(); c.rotate(turn); c.beginPath(); c.moveTo(0, -.05); c.bezierCurveTo(-wide * 1.1, .08, -wide, long * .9, -.045, long); c.lineTo(0, long - .055); c.lineTo(.045, long); c.bezierCurveTo(wide, long * .9, wide * 1.1, .08, 0, -.05);
    const g = c.createLinearGradient(0, -.05, 0, long); g.addColorStop(0, css(mix(col, deep, .3))); g.addColorStop(1, css(mix(col, WHITE, k))); c.fillStyle = g; c.fill(); c.lineWidth = .012; c.strokeStyle = css(mix(col, deep, .35), .45); c.stroke(); c.restore();
  }
  c.restore();

  c.translate(-Math.sin(n.yaw) * .4, n.pitch * .3);
  for (const x of [-.285, .285]) oval(x, .095, .1, .065, glow(x, .095, .1, css([1, .42, .55], .5 + n.joy * .25), css([1, .42, .55], 0)));
  for (const [side, lid, raise] of [[-1, n.lidL, n.browL], [1, n.lidR, n.browR]]) {
    const x = side * .178 + n.eyeX * .05, y = .21 + n.eyeY * .04, open = Math.max(0, 1 - lid), tall = (.078 + n.wide * .012) * open;
    if (tall > .02) { oval(x, y, .05, tall, ink); if (open > .6) oval(x - .014, y + .033, .015, .015, '#fff'); }
    else line(.026, ink, () => { const bend = n.joy > .5 ? .05 : -.035; c.moveTo(x - .058, y); c.quadraticCurveTo(x, y + bend * 1.6, x + .058, y); });
    if (n.brows > .55) line(.018, css(deep, Math.min(1, n.brows) * .75), () => { const by = .35 + raise * .045, tilt = n.frown * .03; c.moveTo(side * .222, by - tilt); c.quadraticCurveTo(side * .18, by + .02, side * .135, by + tilt); });
  }
  const wide = n.width * (1.15 - n.round * .3), jaw = Math.max(0, n.jaw), bend = n.smile * .03;
  if (jaw < .12) line(.017, ink, () => { c.moveTo(-wide, .095 + bend * .5); c.quadraticCurveTo(0, .095 - bend * 1.5, wide, .095 + bend * .5); });
  else if (n.round > .5) oval(0, .075, wide, .02 + jaw * .055, css([.27, .04, .13]));
  else { c.beginPath(); c.moveTo(-wide, .1 + bend * .5); c.quadraticCurveTo(0, .1 - bend * .5, wide, .1 + bend * .5); c.bezierCurveTo(wide * .8, .1 - jaw * .16, -wide * .8, .1 - jaw * .16, -wide, .1 + bend * .5); c.fillStyle = css([.27, .04, .13]); c.fill(); }
  c.restore(); c.setTransform(1, 0, 0, 1, 0, 0);
}
