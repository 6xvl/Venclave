// What a spirit sounds like, made from nothing: numbers in, samples out, so the page and a test get the same.
// The same soft material as the installer's sounds (scripts/sounds.py): one bent stroke, no hard edge, hardly any echo.
const RATE = 48000, soft = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };

// One stroke: `from` to `to` hertz within `flex` ms. `body` adds the octave below, which is what feels warm.
function clay(from, to, ms, attack, decay, flex, { pan = 0, body = .22, air = 0 } = {}) {
  const n = Math.round(ms * RATE / 1000), out = [new Float32Array(n), new Float32Array(n)]; let phase = 0, low = 0, seed = 7;
  for (let i = 0; i < n; i++) {
    const t = i * 1000 / RATE; phase += 2 * Math.PI * from * (to / from) ** soft(t / flex) / RATE;
    const press = Math.exp(-t / (decay * .34)); seed = seed * 16807 % 2147483647; low += (seed / 1073741824 - 1 - low) * .09;
    const v = (Math.sin(phase) * (1 - .14 * press * Math.sin(phase) ** 2) + body * Math.sin(phase / 2) + air * low) * soft(t / attack) * Math.exp(-((t / decay) ** 1.35)) * soft((ms - t) / Math.min(32, ms / 3));
    out[0][i] = v * (1 - pan); out[1][i] = v * (1 + pan);
  }
  return out;
}
function layer(...parts) {
  const n = Math.max(...parts.map(([at, , s]) => Math.round(at * RATE / 1000) + s[0].length)), out = [new Float32Array(n), new Float32Array(n)];
  for (const [at, gain, s] of parts) for (const c of [0, 1]) for (let i = 0, o = Math.round(at * RATE / 1000); i < s[c].length; i++) out[c][o + i] += s[c][i] * gain;
  return out;
}

// How loud at most, in dB, and the sound.
const SOUNDS = {
  wake: () => [-24, layer([0, 1, clay(262, 392, 620, 130, 330, 420, { body: .3, air: .5 })], [210, .35, clay(524, 588, 420, 90, 190, 260, { pan: .12, body: 0 })])],
  look: () => [-29, layer([0, 1, clay(494, 587, 120, 14, 46, 70, { pan: -.14 })], [150, .8, clay(587, 698, 130, 14, 50, 74, { pan: .14 })])],
  news: () => [-19, layer([0, 1, clay(392, 440, 520, 20, 180, 70, { pan: -.08 })], [84, .62, clay(659, 659, 470, 40, 160, 1, { pan: .16, body: .1 })], [150, .3, clay(880, 880, 430, 62, 130, 1, { pan: -.18, body: 0 })])],
  worry: () => [-24, layer([0, 1, clay(415, 330, 360, 22, 125, 150)], [130, .55, clay(349, 277, 380, 30, 140, 190, { pan: .1 })])],
  hop: () => [-31, clay(196, 147, 110, 7, 34, 42, { body: .5, air: .8 })],
  laugh: () => [-25, layer(...[0, 118, 232, 352].map((at, i) => [at, 1 - i * .17, clay(494 - i * 26, 415 - i * 22, 120, 16, 44, 62, { pan: i % 2 ? .1 : -.1, air: .7 })]))],
  wink: () => [-27, clay(470, 638, 96, 8, 26, 23)],   // the installer's own, when its logo is poked
  sleep: () => [-28, clay(330, 196, 900, 190, 420, 760, { body: .34, air: .6 })],
};
const loudness = (db, s) => { let top = 0; for (const c of s) for (const v of c) top = Math.max(top, Math.abs(v)); const g = 10 ** (db / 20) / (top || 1); return s.map(c => c.map(v => v * g)); };
const soundOf = name => loudness(...SOUNDS[name]());
