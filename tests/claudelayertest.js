// Only plugins/_core/Claude may touch Claude's app, so that an update of Claude is repaired there. The places outside it are
// counted for each file and may only get fewer: node claudelayertest.js     after some are gone: node claudelayertest.js lower
const fs = require('fs'), path = require('path'), assert = require('assert/strict'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), KEPT = path.join(__dirname, 'claudelayer.json');
const TOUCH = new RegExp([
  /__react/, /\b_cache\b/, /\bmainModule\b/, /\bexecuteJavaScript\b/,
  /epitaxy|\bdframe|\bProseMirror\b/, /\bdata-(?:cds|testid|session-id|turn-key|row-gap|ring-arc|rail-|titlebar-|chrome-|reduce-motion|autoscroll)/,
  /\bdocument\.(?:querySelector(?:All)?|getElementsBy\w+)\((?!\s*['"`][#.[](?:data-)?ven)/,   // not what is Venclave's own
].map(r => r.source).join('|'), 'g');
const count = text => (text.replace(/^\s*\/\/.*$/gm, '').match(TOUCH) || []).length;

function check(now, kept) {
  const more = Object.keys(now).filter(f => now[f] > (kept[f] || 0));
  return more.length ? `These touch Claude's app in more places than before:\n${more.map(f => `  ${f}: ${now[f]}, allowed ${kept[f] || 0}`).join('\n')}
Put what finds something in Claude into plugins/_core/Claude: in its page as a point { name, when, ways, right, without } for find.js,
as in Page/titlebar.js. Venclave's own elements have a name that begins with ven: '#ven-…', '[data-ven-…]', '.ven-…'.` : '';
}

// Those git knows or would add: plugins with publish: false stay out.
const files = execFileSync('git', ['-C', ROOT, 'ls-files', '-co', '--exclude-standard', '-z', 'plugins'], { encoding: 'utf8' }).split('\0')
  .filter(f => /\.[cm]?[jt]s$/.test(f) && !f.startsWith('plugins/_core/Claude/') && fs.existsSync(path.join(ROOT, f)));
const now = {};
for (const f of [...new Set(files)].sort()) { const n = count(fs.readFileSync(path.join(ROOT, f), 'utf8')); if (n) now[f] = n; }
const kept = JSON.parse(fs.readFileSync(KEPT, 'utf8')), wrong = check(now, kept);

// The check itself: a new place is seen in an old file and in a new one, own elements and comments are not.
const [old] = Object.keys(kept);
assert.match(check({ ...kept, [old]: kept[old] + count("bar.closest('.epitaxy-titlebar')") }, kept), new RegExp(`${old}: ${kept[old] + 1}, allowed ${kept[old]}`));
assert.match(check({ 'plugins/New/page.js': count("document.querySelector('main')") }, kept), /New\/page\.js: 1, allowed 0[\s\S]*_core\/Claude/);
assert.equal(count("document.querySelector('[data-ven-bots]')\n  // executeJavaScript"), 0);

if (wrong) { console.error(wrong); process.exitCode = 1; }
else {
  const fewer = Object.keys(kept).filter(f => (now[f] || 0) < kept[f]);
  if (process.argv[2] === 'lower') fs.writeFileSync(KEPT, JSON.stringify(now, null, 2) + '\n');
  else if (fewer.length) console.log(`Fewer than allowed, well done. Keep it so: node tests/claudelayertest.js lower\n  ${fewer.join('\n  ')}`);
  console.log(`claude layer ok: ${Object.values(now).reduce((a, b) => a + b, 0)} places outside it`);
}
