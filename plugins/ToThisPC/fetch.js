// Brings a cloud chat to this PC with Claude Code's own `--teleport`, and says which chat it became.
// It gets its own copy of the project, a Git worktree where Claude keeps such copies too. Teleport switches branches, and in
// the person's own folder that could replace files, end up in the middle of a rebase, or pull the branch from under another chat.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const CHAT = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const LONGEST = 5 * 60 * 1000, MOST = 4 * 1024 * 1024;

// What went wrong, in words for the person who pressed the button.
class Refused extends Error {}

function run(file, args, { cwd, env, ms = LONGEST } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const said = { out: '', err: '' };
    for (const [key, stream] of [['out', child.stdout], ['err', child.stderr]]) {
      stream.setEncoding('utf8').on('data', text => { if (said[key].length < MOST) said[key] += text; });
    }
    const timer = setTimeout(() => { child.kill(); reject(new Refused('It took too long, so it was stopped.')); }, ms);
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, ...said }); });
  });
}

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
  if (!found.length) throw new Refused('Claude Code was not found on this PC. Open a chat here once, then try again.');
  return found[0].file;
}

const git = (folder, ...args) => run('git', ['-C', folder, ...args])
  .catch(e => { throw e.code === 'ENOENT' ? new Refused('Git was not found on this PC.') : e; });

const line = async (folder, ...args) => {
  const { code, out, err } = await git(folder, ...args);
  if (code) throw new Refused('Git could not do it: ' + (err.trim().split('\n').pop() || args[0]).slice(0, 300));
  return out.trim();
};
const branchOf = folder => line(folder, 'branch', '--show-current');

// Where the project itself is, also when a subfolder or one of its copies was picked.
async function projectOf(folder) {
  const { code, out } = await git(folder, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  if (code) throw new Refused('That folder is not a Git project. Pick the folder of the project this chat works on.');
  const shared = path.normalize(out.trim());
  return { shared, root: path.basename(shared) === '.git' ? path.dirname(shared) : path.normalize(await line(folder, 'rev-parse', '--show-toplevel')) };
}

// A link can lead into the project itself, and Git on Windows deletes what is behind it.
function hasLink(folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).some(e => e.isSymbolicLink() || (e.isDirectory() && hasLink(path.join(folder, e.name))));
}
// Only if it is still where the copy began: then no commit is lost with it.
const dropBranch = (root, { branch, start }) => git(root, 'update-ref', '-d', 'refs/heads/' + branch, start);

// A copy with a link in it, or without force with anything new in it, stays.
async function drop(root, copy, ...force) {
  if (fs.existsSync(copy.at) && (hasLink(copy.at) || (await git(root, 'worktree', 'remove', ...force, copy.at)).code)) return;
  await dropBranch(root, copy);
}

async function copyFor(chat, { root, shared }, from) {
  const start = await line(from, 'rev-parse', '--verify', 'HEAD');
  const base = path.join(root, '.claude', 'worktrees');
  // So that Git doesn't list the copies as new files of the project.
  if ((await git(root, 'check-ignore', '-q', path.join(base, 'x'))).code) {
    const list = path.join(shared, 'info', 'exclude'), rule = '/.claude/worktrees/';
    fs.mkdirSync(path.dirname(list), { recursive: true });
    if (!fs.existsSync(list) || !fs.readFileSync(list, 'utf8').split(/\r?\n/).includes(rule)) fs.appendFileSync(list, '\n' + rule + '\n');
  }
  const name = 'cloud-' + chat.replace(/[^a-z0-9]/gi, '').slice(-6).toLowerCase() + '-' + Date.now().toString(36);
  const at = path.join(base, name), branch = 'claude/' + name;
  try { await line(root, 'worktree', 'add', '--no-track', '-b', branch, at, start); } catch (e) {
    // Half made: only what Git itself just put there, so all of it may go.
    await drop(root, { at, branch, start }, '--force', '--force').catch(() => {});
    throw e;
  }
  return { at, branch, start };
}

async function bring({ command, before = [], chat, folder }) {
  const project = await projectOf(folder), copy = await copyFor(chat, project, folder);
  try {
    const got = { chat: await teleport({ command, before, chat, folder: copy.at }), folder: copy.at, branch: await branchOf(copy.at) };
    got.code = got.branch !== copy.branch;
    if (got.code) await dropBranch(project.root, copy);
    return got;
  } catch (e) { await drop(project.root, copy).catch(() => {}); throw e; }
}

async function teleport({ command, before, chat, folder }) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^CLAUDE/.test(key) && key !== 'CLAUDE_CONFIG_DIR') delete env[key];
  // A chat is only kept once something happened in it. /cost is answered on this PC, without a model.
  // The project's own settings are left out: nobody was asked yet whether this folder is trusted.
  const args = ['-p', '/cost', '--teleport', chat.replace(/^cse_/, 'session_'), '--output-format', 'json', '--setting-sources', 'user', '--strict-mcp-config'];
  const { code, out, err } = await run(command, [...before, ...args], { cwd: folder, env });
  let said = null;
  try { said = JSON.parse(out); } catch (e) {}
  if (!code && said && !said.is_error && CHAT.test(said.session_id)) return said.session_id;
  const why = String((said && said.result) || err || (said ? '' : out)).replace(/\x1b\[[0-9;?]*[a-z]/gi, '').replace(/\s*The prompt was not run\.\s*$/, '').trim().slice(0, 600);
  const other = /from a checkout of (\S+?)\.?(\s|$)/.exec(why);
  if (other) throw new Refused(`This chat belongs to the project ${other[1]}. Pick the folder of that project.`);
  throw new Refused(why || 'Claude Code gave no reason.');
}

module.exports = { bring, claudeCode, Refused };
