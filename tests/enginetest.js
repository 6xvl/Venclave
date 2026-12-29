// Claude's own check of what the plugins give its engine. A hooks file it refuses is skipped without a word in the chat, so the
// tool in it is just not there, and a stand-in for the engine doesn't notice. It costs no tokens.
const fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process');
const folders = [];
(function walk(dir) {
  if (fs.existsSync(path.join(dir, '.claude-plugin', 'plugin.json'))) folders.push(dir);
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory() && !/private|node_modules|^\./i.test(e.name)) walk(path.join(dir, e.name));
})(path.join(__dirname, '../plugins'));
const claude = (...args) => spawnSync('claude', args.map(a => `"${a}"`), { shell: true, encoding: 'utf8', timeout: 60000 });
if (claude('--version').status !== 0) { console.log('enginetest skipped: there is no claude on PATH'); process.exit(); }
const refused = folders.map(folder => [folder, claude('plugin', 'validate', folder)]).filter(([, run]) => run.status !== 0);
for (const [folder, run] of refused) console.error(`${folder}\n${run.stdout}${run.stderr}`);
if (refused.length || folders.length < 5) { console.error(`enginetest: ${refused.length} of ${folders.length} refused`); process.exit(1); }
console.log(`enginetest ok, ${folders.length} folders`);
