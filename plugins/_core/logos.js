const fs = require('fs');
const path = require('path');

// The logo of the first name that has one: a file in `logos` whose name is a word in it, so "ngrok" is not Grok.
// Gives { key, uri }, black on nothing, or null.
const FOLDER = path.join(__dirname, '..', 'Providers', 'logos');
let files = null;
const load = () => {
  try { return fs.readdirSync(FOLDER).filter(f => f.endsWith('.svg')).map(f => f.slice(0, -4)).map(key => ({ key, uri: '', word: new RegExp(`(?<![a-z])${key.replace('-', '[ -]?')}(?![a-z])`, 'i') })); } catch (e) { return []; }
};
module.exports = function logoFor(...names) {
  files ||= load();
  for (const name of names) {
    const found = name && files.find(f => f.word.test(name));
    if (!found) continue;
    found.uri ||= 'data:image/svg+xml,' + encodeURIComponent(fs.readFileSync(path.join(FOLDER, found.key + '.svg'), 'utf8').replace(/currentColor/g, '#000').replace(/ (height|width|style)="[^"]*"/g, ''));
    return found;
  }
  return null;
};
