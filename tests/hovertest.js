// The buttons in the panel share one hover. A second rule for one of them can win over it and make the button vanish.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const dir = path.join(__dirname, '../plugins/PluginsV2');
const rules = fs.readdirSync(dir).filter(f => f.endsWith('.js')).flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').match(/#venclave [^{}\n]*:hover[^{}\n]*\{[^}]*\}/g) || []);
const buttons = /\.v-(icon|small|main|tabs button|views button|updates>button)\b/, found = rules.filter(r => buttons.test(r.split('{')[0]));
assert.equal(found.length, 1, 'One hover for all buttons, in ui.js. Change that one instead of adding another:\n' + found.join('\n'));
assert.match(found[0], /background:var\(--v-text\);color:var\(--v-card\)/);
console.log('hovertest: ok');
