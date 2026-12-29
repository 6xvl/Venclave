// What a plugin can say about itself: in plugin.json in any language, or in the definition a JavaScript or
// TypeScript plugin exports. Checked here once; the gate, the host and the panel all use the checked result.
//   { description, defaultEnabled, uses: ["css"], settings: { color: { type: "color", label, default } } }
const fs = require('fs');
const path = require('path');

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const plain = v => !!v && typeof v === 'object' && !Array.isArray(v);

// The kinds of setting. Each has the extra fields it takes, its default, and what is wrong with a value ('' if nothing).
const TYPES = {
  switch: { fields: [], empty: () => false, wrong: (s, v) => typeof v === 'boolean' ? '' : 'must be true or false' },
  text: { fields: [], empty: () => '', wrong: (s, v) => typeof v !== 'string' ? 'must be text' : v.length > 100000 ? 'is too long' : '' },
  textarea: { fields: [], empty: () => '', wrong: (s, v) => typeof v !== 'string' ? 'must be text' : v.length > 100000 ? 'is too long' : '' },
  color: { fields: [], empty: () => '#d97757', wrong: (s, v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? '' : 'must be a colour like #d97757' },
  number: {
    fields: ['min', 'max', 'step'],
    empty: s => s.min === undefined ? 0 : s.min,
    wrong: (s, v) => typeof v !== 'number' || !isFinite(v) ? 'must be a number' : v < s.min ? 'must be at least ' + s.min : v > s.max ? 'must be at most ' + s.max : '',
  },
  choice: { fields: ['options'], empty: s => s.options[0], wrong: (s, v) => s.options.includes(v) ? '' : 'must be one of ' + s.options.join(', ') },
};

function only(what, given, allowed) {
  for (const k of Object.keys(given)) if (!allowed.includes(k)) throw new Error(`${what} has no "${k}". It can have: ${allowed.join(', ')}`);
}

function setting(key, s) {
  const what = `setting "${key}"`;
  if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key)) throw new Error(`${what} needs a name of letters, digits and _`);
  if (!plain(s) || !own(TYPES, s.type)) throw new Error(`${what} needs a type: ${Object.keys(TYPES).join(', ')}`);
  const type = TYPES[s.type];
  only(what, s, ['type', 'label', 'default', 'paid', 'public', ...type.fields]);
  for (const k of ['paid', 'public']) if (s[k] !== undefined && typeof s[k] !== 'boolean') throw new Error(`${what}: ${k} must be true or false`);
  if (s.label !== undefined && typeof s.label !== 'string') throw new Error(`${what}: label must be text`);
  for (const k of ['min', 'max', 'step']) if (s[k] !== undefined && typeof s[k] !== 'number') throw new Error(`${what}: ${k} must be a number`);
  if (s.type === 'choice' && !(Array.isArray(s.options) && s.options.length && s.options.every(o => typeof o === 'string'))) throw new Error(`${what}: options must be a list of texts`);
  const value = s.default === undefined ? type.empty(s) : s.default;
  const wrong = type.wrong(s, value);
  if (wrong) throw new Error(`${what}: default ${wrong}`);
  return { ...s, key, label: s.label || key, default: value };
}

// Returns { description, defaultEnabled, uses, settings }. uses is null when the plugin doesn't say.
function check(given, listable) {
  const { description = '', defaultEnabled = false, uses, settings = {} } = given;
  if (typeof description !== 'string') throw new Error('description must be text');
  if (typeof defaultEnabled !== 'boolean') throw new Error('defaultEnabled must be true or false');
  if (uses !== undefined && !Array.isArray(uses)) throw new Error('uses must be a list');
  for (const u of uses || []) if (!listable.includes(u)) throw new Error(`uses can't have "${u}". It can have: ${listable.join(', ')}`);
  if (!plain(settings)) throw new Error('settings must be { name: { type, ... } }');
  return { description, defaultEnabled, uses: uses ? [...new Set(uses)] : null, settings: Object.keys(settings).map(k => setting(k, settings[k])) };
}

const FIELDS = ['description', 'defaultEnabled', 'uses', 'settings'];

// plugin.json wins over the definition. All of it is optional.
function describe(dir, def, listable) {
  const given = {};
  for (const f of FIELDS) if (def[f] !== undefined) given[f] = def[f];
  const file = path.join(dir, 'plugin.json');
  if (!fs.existsSync(file)) return check(given, listable);
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (!plain(json)) throw new Error('it must be { ... }');
    only('it', json, FIELDS);
    return check({ ...given, ...json }, listable);
  } catch (e) { throw new Error('plugin.json: ' + e.message); }
}

// The user's choices, in data\<Name>.settings.json. Only what differs from the default is written.
class Settings {
  constructor(name, specs, dataDir) { Object.assign(this, { specs, file: path.join(dataDir, name + '.settings.json') }); }

  read() {
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) {}
    return plain(saved) ? saved : {};
  }
  spec(key) {
    const s = this.specs.find(x => x.key === key);
    if (!s) throw new Error(`there is no setting "${key}"`);
    return s;
  }
  // A saved value that no longer fits, after the plugin changed, gives the default.
  get(key) {
    const s = this.spec(key), saved = this.read();
    return own(saved, key) && !TYPES[s.type].wrong(s, saved[key]) ? saved[key] : s.default;
  }
  set(key, value) { this.setMany({ [key]: value }); }
  setMany(values) {
    const saved = this.read();
    for (const [key, value] of Object.entries(values)) {
      const s = this.spec(key), wrong = TYPES[s.type].wrong(s, value);
      if (wrong) throw new Error(`${s.label} ${wrong}`);
      if (value === s.default) delete saved[key]; else saved[key] = value;
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(saved, null, 2));
    fs.renameSync(this.file + '.tmp', this.file);
  }
  list() { return this.specs.map(s => ({ ...s, value: this.get(s.key) })); }
}

const accepts = (s, value) => own(TYPES, s.type) && !TYPES[s.type].wrong(s, value);

module.exports = { describe, Settings, accepts };
