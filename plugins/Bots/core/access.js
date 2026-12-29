const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const modes = ['default', 'acceptEdits', 'auto', 'bypassPermissions'];
const rank = mode => modes.indexOf(mode);

function safe(dir, place) {
  if (typeof place !== 'string' || !path.isAbsolute(place) || /private|^[\\/]{2}/i.test(place) ||
      place === path.parse(place).root || !path.relative(os.homedir(), place)) return false;
  const data = path.basename(dir) === 'Bots' ? path.dirname(dir) : dir;
  const within = (a, b) => {
    const rel = path.relative(a, b);
    return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
  };
  try {
    return !within(data, place) && !within(place, data) && fs.realpathSync(place) === place && fs.statSync(place).isDirectory();
  } catch { return false; }
}

function access(dir, { may, place }) {
  if (may === undefined || may === '') return {};
  if (rank(may) < 0 || !safe(dir, place)) throw Error('Choose a mode and a local work folder.');
  return { may, place };
}

module.exports = { rank, safe, access };
