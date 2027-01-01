const fs = require('fs'), path = require('path');

// The Claude Code that the app has downloaded: <version>/<build>/claude.exe, the newest one.
function claudeCode(userData) {
  const root = path.join(userData, 'claude-code'), found = [];
  const list = at => { try { return fs.readdirSync(at); } catch (e) { return []; } };
  for (const version of list(root).filter(v => /^\d+(\.\d+)+$/.test(v))) {
    for (const build of ['', ...list(path.join(root, version))]) {
      const file = path.join(root, version, build, 'claude.exe');
      try { found.push({ file, version, at: fs.statSync(file).mtimeMs }); } catch (e) {}
    }
  }
  found.sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }) || b.at - a.at);
  if (!found.length) throw new Error('Claude Code was not found on this PC. Open a chat here once, then try again.');
  return found[0].file;
}

const configDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(require('node:os').homedir(), '.claude');
module.exports = { claudeCode, configDir };
