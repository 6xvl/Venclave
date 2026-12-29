// Puts downloaded files in place. While that goes on, and until the next start if Claude's running parts are among them, a small
// stand-in is where plugin-host.js was: after a crash it finishes what is still to do before any plugin runs, or takes it back.
// The stand-in carries the text of this file and of those it needs, as they were when this one was loaded: by the time it is
// written, an update may have put others in their place.
//   job: { root, backup, steps }, the journal
//   step: { to, put: true, had }  from updates\stage, where had says that there is an old one     { to }  is taken away
const fs = require('fs');
const path = require('path');
const shapes = require('./shapes');
const HOST = 'tools/plugin-host.js', MARK = '// Venclave: an update is not finished.';
const hostStep = { to: HOST, put: true, had: true };

const carried = new Map();
function carry(name) {
  if (carried.has(name)) return;
  carried.set(name, fs.readFileSync(path.join(__dirname, name + '.js'), 'utf8'));
  for (const [, next] of carried.get(name).matchAll(/require\('(\.\/\w+)'\)/g)) carry(next);
}
if (typeof __dirname === 'string') carry('./swap');   // not in the stand-in, which writes no other

const staged = (root, to) => path.join(root, 'updates', 'stage', to);
const paths = ({ root, backup }, { to }) => ({ to: path.join(root, to), next: staged(root, to), old: path.join(backup, to) });
function move(from, to) {
  try { fs.renameSync(from, to); }
  catch (e) { if (e.code !== 'ENOENT') throw e; fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); }
}
// Into the backup, beside what is there already. Only the host's place is written over: guard has made its copy.
function away(step, { to, old }) { if (step.to !== HOST && fs.existsSync(to)) move(to, fs.existsSync(old) ? `${old}.${Date.now()}` : old); }

// Both go a step at a time, so that the caller can pause, and can be begun again after they were cut off anywhere.
function* forward(job, steps) {
  for (const step of steps) {
    yield;
    const at = paths(job, step);
    if (step.put && !fs.existsSync(at.next)) {
      if (fs.existsSync(at.to) && (!step.had || fs.existsSync(at.old))) continue;
      throw new Error('a downloaded file is gone: ' + step.to);
    }
    away(step, at);
    if (step.put) move(at.next, at.to);
  }
}
function* back(job, steps) {
  for (const step of steps) {
    yield;
    const at = paths(job, step);
    // The host is only ever written over, so there is one at every moment.
    if (step.put && step.to !== HOST && !fs.existsSync(at.next) && fs.existsSync(at.to) && (!step.had || fs.existsSync(at.old))) move(at.to, at.next);
    if (!fs.existsSync(at.old)) continue;
    away(step, at);
    move(at.old, at.to);
  }
}

const unfinished = root => { try { return fs.readFileSync(path.join(root, HOST), 'utf8').startsWith(MARK); } catch (e) { return false; } };

// For the stand-in, should finish itself fail: the old runtime from the backup, in as few lines as can be. The plugins stay as
// they are. Returns the old host's text.
function rescue(fs, path, root, backup, steps) {
  for (const { to } of steps) {
    const old = path.join(backup, to), copy = path.join(root, 'updates', 'rescue');
    try { if (!to.startsWith('plugins/') && fs.existsSync(old)) { fs.copyFileSync(old, copy); fs.renameSync(copy, path.join(root, to)); } } catch (e) {}
  }
  return fs.readFileSync(path.join(backup, 'tools', 'plugin-host.js'), 'utf8');
}

// Puts the stand-in there for these steps. Called again, it stands for the new ones alone.
function guard({ root, backup }, steps) {
  const job = shapes.check('journal', { root, backup, steps: steps.filter(s => s.to !== HOST).concat(hostStep) }), { to, next, old } = paths(job, hostStep);
  for (const copy of [old, next]) if (!fs.existsSync(copy)) { fs.mkdirSync(path.dirname(copy), { recursive: true }); fs.copyFileSync(to, copy); }
  standIn(job, 'finish');
}
// Before a swap is undone while Claude runs: cut off in the middle, the next start goes on undoing it.
const guardBack = job => standIn(job, 'undo');

function standIn(job, how) {
  const { root, backup } = job, to = path.join(root, HOST);
  const text = `${MARK} This finishes it, then starts the real plugin-host.js.
const carried = {\n${[...carried].map(([n, code]) => `  '${n}': function (module, require) {\n${code}\n  },\n`).join('')}};
const load = name => { if (!carried[name]) return require(name); const module = { exports: {} }; carried[name](module, load); return module.exports; };
const root = ${JSON.stringify(root)}, backup = ${JSON.stringify(backup)}, journal = ${JSON.stringify(JSON.stringify(job))};
let host;
try { host = load('./swap').${how}(root, journal); }
catch (e) { host = (${rescue})(require('fs'), require('path'), root, backup, JSON.parse(journal).steps); }
return new Function('require', '__venclaveRoot', host)(require, typeof __venclaveRoot === 'string' ? __venclaveRoot : '');\n`;
  const made = path.join(root, 'updates', 'plugin-host.js'), file = fs.openSync(made, 'w');
  try { fs.writeSync(file, text); fs.fsyncSync(file); } finally { fs.closeSync(file); }
  fs.renameSync(made, to);
}

// Takes the rest of it back, and returns the text of the old host.
function undo(root, journal) {
  const job = shapes.read('journal', journal);
  for (const _ of back(job, job.steps));
  return fs.readFileSync(path.join(root, HOST), 'utf8');
}

// Returns the text of the host to run, which is there whatever happens to the update.
function finish(root, journal) {
  const hosts = [path.join(root, HOST), staged(root, HOST)];
  try {
    const job = shapes.read('journal', journal);
    hosts.splice(1, 0, paths(job, hostStep).old);
    try { for (const _ of forward(job, job.steps)); } catch (e) { for (const _ of back(job, job.steps)); }
  } catch (e) {}
  for (const file of hosts) {
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : MARK;
    if (!text.startsWith(MARK)) return text;
  }
  throw new Error('Venclave: plugin-host.js is gone, run the installer again');
}

// What the stand-in still has to do, and whether the new host is on the stage: before the swap, and again when it was taken back.
const waiting = root => shapes.read('journal', JSON.parse(/^const root = .*, journal = (".*");$/m.exec(fs.readFileSync(path.join(root, HOST), 'utf8'))[1]));
const hostWaits = root => fs.existsSync(staged(root, HOST));

module.exports = { hostStep, forward, back, guard, finish, unfinished, waiting, hostWaits, guardBack, undo };
