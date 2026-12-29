const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { directory } = require('./read-hook.cjs');
const hook = fs.readFileSync(require.resolve('./read-hook.cjs'), 'utf8');
const deny = ['Agent', 'Task', 'Bash', 'PowerShell', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch',
  'ToolSearch', 'Skill', 'SlashCommand', 'ExitPlanMode', 'EnterWorktree', 'ExitWorktree', 'ScheduleWakeup', 'CronCreate', 'CronDelete',
  'SendMessage', 'TeamCreate', 'TeamDelete', 'TaskCreate', 'TaskUpdate', 'LSP', 'Computer', 'mcp__*',
  'Read(**/.env*)', 'Read(**/.ssh/**)', 'Read(**/.aws/**)', 'Read(**/*Private*/**)', 'Read(**/*.pem)', 'Read(**/*.key)'];

function policy(cwd, memory, folders) {
  const root = directory(cwd);
  const roots = [...new Set([root, directory(memory), ...folders.map(directory)])];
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
    install() {
      fs.mkdirSync(config);
      fs.writeFileSync(script, hook, { flag: 'wx' });
      fs.writeFileSync(file, expected, { flag: 'wx' });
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
  };
}

module.exports = { policy };
