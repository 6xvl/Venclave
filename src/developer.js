const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const file = path.join(process.env.APPDATA, 'Venclave', 'developer.json');
if (process.argv[2] === 'on') fs.writeFileSync(file, JSON.stringify({ source: root }));
else if (process.argv[2] === 'off') fs.rmSync(file, { force: true });
else throw Error('Use on or off');
