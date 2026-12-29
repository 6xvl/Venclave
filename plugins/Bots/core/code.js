const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

async function refresh(dir, repos, signal, exec = execFile, limit = 50 * 1024 * 1024) {
  fs.mkdirSync(dir, { recursive: true });
  if (fs.realpathSync(dir) !== dir) throw Error();
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1' };
  const roots = [];
  for (const repo of repos) {
    if (!/^[a-z0-9-]+\/(?!\.{1,2}$)[a-z0-9_.-]+$/.test(repo)) throw Error();
    const root = path.join(dir, repo.replace('/', '='));
    fs.rmSync(root, { recursive: true, force: true });
    const size = folder => {
      let total = 0;
      for (const name of fs.readdirSync(folder)) {
        const item = path.join(folder, name), stat = fs.lstatSync(item);
        total += stat.isDirectory() ? size(item) : stat.size;
        if (total > limit) throw Error();
      }
      return total;
    };
    try {
      await new Promise((resolve, reject) => {
        const child = exec('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always',
          '-c', 'http.followRedirects=false', 'clone', '--template=', '--depth=1', '--single-branch', '--no-tags', '--no-recurse-submodules',
          `https://github.com/${repo}.git`, root], { cwd: dir, env, signal, timeout: 60000, windowsHide: true }, err => err ? reject(err) : resolve());
        const timer = setInterval(() => { try { if (fs.existsSync(root)) size(root); } catch { child.kill(); } }, 250);
        timer.unref?.();
        child.once('exit', () => clearInterval(timer));
        child.once('error', () => clearInterval(timer));
      });
      size(root);
      roots.push(root);
    } catch {
      fs.rmSync(root, { recursive: true, force: true });
      throw Error('A code snapshot could not be refreshed or exceeded its size limit.');
    }
  }
  return roots;
}

module.exports = { refresh };
