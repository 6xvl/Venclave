// A theme is { name, light, dark }, each half with these colours.
const KEYS = ['back', 'side', 'card', 'text', 'dim', 'accent', 'glow'];
const HEX = /^#[0-9a-f]{6}$/i;

module.exports = function check(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error('it must be { "name", "light", "dark" }');
  if (typeof t.name !== 'string' || !t.name.trim() || t.name.length > 40) throw new Error('name must be a text of at most 40 letters');
  const out = { name: t.name.trim() };
  for (const mode of ['light', 'dark']) {
    const given = t[mode];
    if (!given || typeof given !== 'object') throw new Error(`${mode} is missing`);
    for (const k of KEYS) if (typeof given[k] !== 'string' || !HEX.test(given[k])) throw new Error(`${mode}.${k} must be a colour like #1f2430`);
    out[mode] = Object.fromEntries(KEYS.map(k => [k, given[k].toLowerCase()]));
  }
  return out;
};
