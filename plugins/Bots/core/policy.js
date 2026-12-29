const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const { directory } = require('./read-hook.cjs');
const hook = fs.readFileSync(require.resolve('./read-hook.cjs'), 'utf8');
const deny = ['Agent', 'Task', 'Bash', 'PowerShell', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch',
  'ToolSearch', 'Skill', 'SlashCommand', 'ExitPlanMode', 'EnterWorktree', 'ExitWorktree', 'ScheduleWakeup', 'CronCreate', 'CronDelete',
  'SendMessage', 'TeamCreate', 'TeamDelete', 'TaskCreate', 'TaskUpdate', 'LSP', 'Computer', 'mcp__*',
  'Read(**/.env*)', 'Read(**/.ssh/**)', 'Read(**/.aws/**)', 'Read(**/*Private*/**)', 'Read(**/*.pem)', 'Read(**/*.key)'];

// The chat runs in `cwd`, which is the same for every job of a bot, and may read only this job's folder in it.
function policy(cwd, job, memory, folders) {
  const root = directory(cwd);
  const holds = (outer, inner) => { const way = path.relative(outer, inner); return !way || !way.startsWith('..') && !path.isAbsolute(way); };
  if (folders.map(directory).some(folder => holds(folder, root) || holds(root, folder))) throw Error();   // the other jobs are in there
  const roots = [...new Set([directory(job), directory(memory), ...folders.map(directory)])];
  const allow = roots.map(folder => {
    const value = folder.replace(/\\/g, '/');
    if (/[\[\]{}()*?!\r\n]/.test(value)) throw Error();
    const absolute = value.replace(/^([a-z]):\//i, (_, drive) => `${drive.toLowerCase()}/`).replace(/^\//, '');
    return `Read(//${absolute.replace(/\/$/, '')}/**)`;
  });
  const identity = fs.statSync(root, { bigint: true });
  const config = path.join(root, '.claude');
  const script = path.join(config, 'bot-read.cjs');
  const file = path.join(config, 'settings.json');
  const commandPath = script.replace(/\\/g, '/');
  if (/["`$%!?\r\n]/.test(commandPath)) throw Error();
  const args = Buffer.from(JSON.stringify([root, ...roots])).toString('base64');
  const expected = JSON.stringify({ permissions: { defaultMode: 'dontAsk', allow, deny }, hooks: { PreToolUse: [{ matcher: '*', hooks: [
    { type: 'command', command: `node "${commandPath}" ${args}`, timeout: 5 },
  ] }] } }, null, 2) + '\n';
  return {
    async install(signal) {
      fs.mkdirSync(config, { recursive: true });
      if (fs.realpathSync(config) !== config) throw Error();
      for (const [target, text] of [[script, hook], [file, expected]]) {
        const now = fs.lstatSync(target, { throwIfNoEntry: false });
        if (now?.isFile() && now.nlink === 1 && fs.readFileSync(target, 'utf8') === text) continue;
        const next = path.join(root, 'next.tmp');   // put in place whole, whatever was there
        fs.rmSync(next, { force: true });
        fs.writeFileSync(next, text, { flag: 'wx' });
        // The last job's chat can still have it open for a moment, and Windows doesn't replace an open file.
        for (let left = 20; ; left--) {
          try { fs.renameSync(next, target); break; }
          catch (err) { if (!left || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) { fs.rmSync(next, { force: true }); throw err; } }
          await wait(150, undefined, { signal });
        }
      }
    },
    runnable() {
      const run = spawnSync('node', [script, args], { cwd: root, input: '{}', timeout: 3000, windowsHide: true, encoding: 'utf8' });
      return run.status === 2 && run.stderr.trim() === 'This needs the person: put it in your result.';
    },
    matches() {
      try {
        const current = fs.statSync(root, { bigint: true });
        return identity.ino === current.ino && identity.dev === current.dev && fs.realpathSync(config) === config && fs.readdirSync(config).sort().join(',') === 'bot-read.cjs,settings.json' &&
          [[file, expected], [script, hook]].every(([target, text]) => {
            const stat = fs.lstatSync(target);
            return stat.isFile() && stat.nlink === 1 && fs.readFileSync(target, 'utf8') === text;
          });
      } catch { return false; }
    },
    // Nothing lies beside our settings and the job folders: Claude would read a .mcp.json or CLAUDE.md there too.
    alone() {
      try {
        return fs.readdirSync(root, { withFileTypes: true }).every(it => it.isDirectory() && (it.name === '.claude' || /^job-[A-Za-z0-9]{6}$/.test(it.name)));
      } catch { return false; }
    },
  };
}

module.exports = { policy };
