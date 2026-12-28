// Which language a plugin is written in, and how it is opened. A plugin folder holds one index file,
// and its ending picks the language. Each language is one file in langs/: drop one in to add another.
//   { name, ext, module(file, tools) }   runs inside Claude and returns a plugin definition
//   { name, ext, command(file, tools) }  runs as its own process: returns [program, ...arguments]
// Either way a plugin reaches Claude through gate.js, and only through it.
const fs = require('fs');
const path = require('path');
const { runProcess } = require('./process');
const { describe } = require('./schema');
const { LISTABLE } = require('./gate');

const LANGS = new Map();
for (const f of fs.readdirSync(path.join(__dirname, 'langs')).sort()) {
  if (!f.endsWith('.js')) continue;
  const lang = require('./langs/' + f);
  LANGS.set('.' + lang.ext, lang);
}

// Returns { file, lang } or null when the folder isn't a plugin.
function find(dir) {
  let names;
  try { names = fs.readdirSync(dir); } catch (e) { return null; }
  const found = names.filter(n => path.parse(n).name === 'index' && LANGS.has(path.extname(n).toLowerCase()));
  if (!found.length) return null;
  // A compiled file next to its source belongs to the source.
  const order = [...LANGS.keys()];
  const rank = n => { const l = LANGS.get(path.extname(n).toLowerCase()); return (l.compiled ? 1000 : 0) + order.indexOf('.' + l.ext); };
  found.sort((a, b) => rank(a) - rank(b));
  return { file: path.join(dir, found[0]), lang: LANGS.get(path.extname(found[0]).toLowerCase()) };
}

function open(name, file, tools) {
  const { lang } = find(path.dirname(file)) || {};
  if (!lang) throw new Error('no language for ' + path.basename(file));
  const def = lang.module ? lang.module(file, tools) : runProcess(name, file, lang, tools);
  if (!def || typeof def !== 'object' || (typeof def.start !== 'function' && typeof def.stop !== 'function')) {
    throw new Error(path.basename(file) + ' must export a plugin definition');
  }
  // Shared with the definition itself, so its own `this` keeps working.
  Object.assign(def, describe(path.dirname(file), def, LISTABLE));
  return { module: def, language: lang.name };
}

module.exports = { find, open, languages: () => [...LANGS.values()].map(l => ({ name: l.name, ext: l.ext })) };
