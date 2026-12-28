// node marktest.js mark.js samples.json: the page's mark must match the installer's.
const fs = require('fs'), M = new Function(fs.readFileSync(process.argv[2], 'utf8') + ';return VenclaveMark')(), want = JSON.parse(fs.readFileSync(process.argv[3]));
let worst = 0, n = 0;
for (const name of Object.keys(M.moods)) want[name].forEach((pts, i) => { M.shapes(M.feeling(M.moods[name][0](i * 0.07), { perk: 0.5, press: 0.25, look: -0.4 })).flat().forEach((p, k) => { n++; worst = Math.max(worst, Math.hypot(p[0] - pts[k][0], p[1] - pts[k][1])); }); });
console.log(n, 'points compared, largest difference', worst.toFixed(6)); process.exit(worst > 0.001 ? 1 : 0);
