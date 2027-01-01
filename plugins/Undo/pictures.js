// Pictures of a project folder, in git stores of our own. The project and its .git are only read.
//   const place = await placeOf(folder, data)        throws plain words: no git, a folder that is too broad, gone
//   const a = await take(place), b = await take(place)          { tree, done, skipped: [paths], fresh: [paths and when they were written] }
//   await changes(place, a.tree, b.tree)             [{ path, was, now, wrote, moved, born, link }], was and now: blob id, '' for no file
//   blobs(dir, ids)                                  Map of id > bytes, without those that are gone
// As a worker it keeps `turns.jsonl`: what changed while a chat worked, and when its tools ran. commands.js says what that means.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { parentPort, workerData } = require('node:worker_threads');

const BIG = 2 << 20, MOST = 1000, LONG = 60_000, WEEK = 7 * 864e5, KEEP = 2, MOST_BYTES = 2e9;   // KEEP is in weeks
// Never copied, also where no .gitignore names them.
const SECRET = /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|id_(rsa|dsa|ecdsa|ed25519)|[^/]*\.(pem|key|pfx|p12|jks|keystore|kdbx)|\.npmrc|\.netrc|\.pypirc|\.git-credentials|credentials(\.json)?)$/i;
const CONFIG = ['core.autocrlf=false', 'core.safecrlf=false', 'core.longpaths=true', 'core.fsmonitor=false', 'core.untrackedCache=false', 'core.attributesFile=',
  'core.hooksPath=/dev/null', 'core.quotePath=false', 'gc.auto=0'].flatMap(line => ['-c', line]);
const env = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' });
const list = bytes => bytes.toString().split('\0').filter(Boolean);
const lines = paths => paths.map(p => p + '\0').join('');
// Jobs with the same key wait for each other.
const queues = new Map();
function inTurn(key, job) {
  const next = (queues.get(key) || Promise.resolve()).then(job), rest = next.catch(() => {});
  queues.set(key, rest);
  rest.then(() => { if (queues.get(key) === rest) queues.delete(key); });
  return next;
}
const inside = (folder, file) => { const way = path.relative(folder, file); return way === '' || !/^\.\.([\\/]|$)/.test(way) && !path.isAbsolute(way); };

// By its full path: Windows would first look for a git.exe in the project.
function program() {
  const name = process.platform === 'win32' ? 'git.exe' : 'git', { PATH = process.env.Path || '', ProgramFiles = '' } = process.env;
  const found = [...PATH.split(path.delimiter), path.join(ProgramFiles, 'Git', 'cmd')].filter(path.isAbsolute).map(dir => path.join(dir, name)).find(file => fs.existsSync(file));
  if (!found) throw new Error('there is no git on this PC');
  return found;
}

function run(args, cwd, input = '') {
  return new Promise((resolve, reject) => {
    const child = spawn(program(), args, { cwd, env: env(), windowsHide: true }), out = [], err = [];
    const clock = setTimeout(() => { child.slow = true; child.kill(); }, LONG);
    child.stdout.on('data', part => out.push(part));
    child.stderr.on('data', part => err.push(part));
    child.stdin.on('error', () => {});
    child.on('error', reject);
    child.on('close', code => {
      clearTimeout(clock);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(Object.assign(new Error(child.slow ? 'the folder is too large for a picture' : 'git could not take a picture'), { slow: child.slow, said: Buffer.concat(err).toString() }));
    });
    child.stdin.end(input);
  });
}
const git = ({ dir, top }, args, input) => run([...CONFIG, '--git-dir', dir, '--work-tree', top, ...args], top, input);

function broad(folder) {
  const { SystemRoot, ProgramFiles, 'ProgramFiles(x86)': old, ProgramData } = process.env;
  return inside(folder, fs.realpathSync.native(os.homedir())) || path.dirname(folder) === folder || [SystemRoot, ProgramFiles, old, ProgramData].some(own => own && inside(own, folder));
}

async function placeOf(folder, data) {
  program();
  let top;
  try { top = fs.realpathSync.native(folder); } catch { throw new Error('the folder is gone'); }
  if (broad(top)) throw new Error('this folder is too broad');
  let objects, exclude;
  const [root, own, more] = (await run(['rev-parse', '--show-toplevel', '--git-path', 'objects', '--git-path', 'info/exclude'], top).catch(() => '')).toString().split(/\r?\n/);
  if (more) {
    const whole = fs.realpathSync.native(root), ignored = await run(['check-ignore', '-q', '--', top], top).then(() => true, () => false);
    [objects, exclude] = [path.resolve(top, own), path.resolve(top, more)];
    if (!ignored && !broad(whole)) top = whole;
  }
  // A new store each week, so that old ones can go as a whole.
  const dir = path.join(data, 'pictures', `${createHash('sha256').update(top.toLowerCase()).digest('hex').slice(0, 16)}-${Math.floor(Date.now() / WEEK)}`);
  await inTurn(dir, async () => {
    if (fs.existsSync(path.join(dir, 'ready'))) return;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    await run(['init', '-q', '--bare', '--object-format=sha1', '--template=', dir], dir);
    for (const folder of ['info', 'objects/info']) fs.mkdirSync(path.join(dir, folder), { recursive: true });
    fs.writeFileSync(path.join(dir, 'info', 'attributes'), '* -text -filter -diff -ident -working-tree-encoding\n');
    // The first picture borrows what the project's git has, which is fast. `own` copies it after that.
    if (objects) fs.writeFileSync(borrowed(dir), objects.replaceAll('\\', '/') + '\n');
    fs.writeFileSync(path.join(dir, 'ready'), '');
    void clean(data);
  });
  fs.utimesSync(path.join(dir, 'ready'), new Date(), new Date());
  fs.writeFileSync(path.join(dir, 'info', 'exclude'), exclude && fs.existsSync(exclude) ? fs.readFileSync(exclude) : '');
  return { top, dir };
}

// Stores that are old go. While all are too large, the largest project loses its oldest one, but none that was used in the last day.
async function clean(data, most = MOST_BYTES) {
  const all = path.join(data, 'pictures'), { readdir, stat, rm } = fs.promises, stores = [];
  const gone = name => rm(path.join(all, name), { recursive: true, force: true }).catch(() => {});
  for (const name of await readdir(all).catch(() => [])) {
    const [, project, week] = /^([0-9a-f]{16})-(\d+)$/.exec(name) || [];
    if (!project) continue;
    if (week < Math.floor(Date.now() / WEEK) - KEEP) { await gone(name); continue; }
    const used = await stat(path.join(all, name, 'ready')).then(ready => ready.mtimeMs, () => Date.now());
    let size = 0;
    for (const entry of await readdir(path.join(all, name), { recursive: true, withFileTypes: true }).catch(() => [])) {
      if (entry.isFile()) size += await stat(path.join(entry.parentPath, entry.name)).then(file => file.size, () => 0);
    }
    stores.push({ name, project, week: Number(week), used, size });
  }
  const sum = some => some.reduce((total, store) => total + store.size, 0), weight = ({ project }) => sum(stores.filter(store => store.project === project));
  while (sum(stores) > most) {
    const [next] = stores.filter(store => store.used < Date.now() - 864e5).sort((a, b) => weight(b) - weight(a) || a.week - b.week);
    if (!next) return;
    await gone(next.name);
    stores.splice(stores.indexOf(next), 1);
  }
}

const borrowed = dir => path.join(dir, 'objects', 'info', 'alternates');
// A command can delete the project's .git too, and then the pictures have to be whole.
async function own(place, tree) {
  if (!fs.existsSync(borrowed(place.dir))) return;
  await git(place, ['pack-objects', '-q', '--revs', '--window=0', path.join(place.dir, 'objects', 'pack', 'pack')], tree + '\n');
  fs.rmSync(borrowed(place.dir));
}

async function take(place) {
  const taken = await shot(place);
  inTurn(place.dir, () => own(place, taken.tree)).catch(() => {});   // it stays borrowed, and the next picture tries again
  return taken;
}
const shot = place => inTurn(place.dir, async () => {
  const index = path.join(place.dir, 'index');
  fs.rmSync(index + '.lock', { force: true });   // left by one that was stopped
  try { return await picture(place); }
  catch (error) {
    if (error.slow) throw error;
    // Something it knew is gone, such as what the project's git cleaned up. Without an index everything is read again.
    fs.rmSync(index + '.lock', { force: true });
    fs.rmSync(index, { force: true });
    return picture(place);
  }
});

async function picture(place) {
  const add = [], skipped = [], fresh = [], folders = [];
  for (const name of new Set(list(await git(place, ['ls-files', '-z', '-o', '-m', '-d', '--exclude-standard'])))) {
    if (name.endsWith('/')) continue;   // another git project
    let stat;
    try { stat = fs.lstatSync(path.join(place.top, name), { throwIfNoEntry: false }); } catch { skipped.push(name); continue; }
    if (stat?.isDirectory()) { folders.push(name); continue; }   // it was a file
    (stat?.size > BIG || SECRET.test(name) ? skipped : add).push(name);
    if (stat) fresh.push([name, Math.max(stat.mtimeMs, stat.ctimeMs)]);
  }
  for (let left = 50; ; left--) {
    // An index that keeps what a skipped file was before would say that it did not change.
    if (skipped.length + folders.length) await git(place, ['update-index', '-z', '--force-remove', '--stdin'], lines([...skipped, ...folders]));
    if (!add.length) break;
    try { await git(place, ['update-index', '-z', '--add', '--remove', '--replace', '--stdin'], lines(add)); break; }
    catch (error) {
      const at = add.indexOf(/Unable to process path (.*)/.exec(error.said)?.[1]);
      if (at < 0 || !left) throw error;
      skipped.push(...add.splice(at, 1));
    }
  }
  return { tree: (await git(place, ['write-tree'])).toString().trim(), done: Date.now(), skipped, fresh };
}

async function changes(place, a, b) {
  const parts = list(await git(place, ['diff-tree', '-r', '-z', '--no-renames', a, b])), found = [];
  const id = text => /^0+$/.test(text) ? '' : text;
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [before, after, was, now] = parts[i].split(' ');
    let stat;
    try { stat = fs.lstatSync(path.join(place.top, parts[i + 1]), { throwIfNoEntry: false }); } catch { /* No time: it stays as it is. */ }
    found.push({ path: parts[i + 1], was: id(was), now: id(now), wrote: stat?.mtimeMs, born: stat?.birthtimeMs, moved: stat?.ctimeMs, link: /1[26]0000/.test(before + after) || undefined });
  }
  return found;
}

function blobs(dir, ids) {
  const { stdout } = spawnSync(program(), [...CONFIG, '--git-dir', dir, 'cat-file', '--batch'], { cwd: dir, env: env(), windowsHide: true, input: ids.join('\n') + '\n', maxBuffer: Infinity });
  const found = new Map();
  for (let at = 0; stdout && at < stdout.length;) {
    const end = stdout.indexOf(10, at), [id, type, size] = stdout.toString('latin1', at, end).split(' ');
    at = end + 1;
    if (type !== 'blob') continue;
    found.set(id, stdout.subarray(at, at + Number(size)));
    at += Number(size) + 1;
  }
  return found;
}

const idOf = bytes => bytes === null ? '' : createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

// --- The worker ---

function real(file) {
  try { return path.join(fs.realpathSync.native(path.dirname(file)), path.basename(file)); } catch { return path.resolve(file); }
}

function keeper(data) {
  const log = path.join(data, 'pictures', 'turns.jsonl'), open = new Map(), slow = new Map();
  const write = row => { fs.mkdirSync(path.dirname(log), { recursive: true }); fs.appendFileSync(log, JSON.stringify(row) + '\n'); };
  void clean(data);
  try {
    const rows = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean), kept = rows.filter(row => { try { return JSON.parse(row).to > Date.now() - KEEP * WEEK; } catch { return false; } });
    if (kept.length < rows.length) { fs.writeFileSync(log + '.tmp', kept.map(row => row + '\n').join('')); fs.renameSync(log + '.tmp', log); }
  } catch { /* Nothing yet, or in use: next time. */ }

  async function begin(turn, last) {
    try {
      if (slow.has(turn.cwd)) throw slow.get(turn.cwd);
      const place = await placeOf(turn.cwd, data);
      turn.place = place;
      turn.before = last?.place?.dir === place.dir && last.after ? last.after : await take(place);
    } catch (error) {
      if (error.slow) slow.set(turn.cwd, error);
      turn.no = error.message;
    }
  }
  async function end(turn, { to, ids, tools }) {
    const row = { session: turn.session, at: turn.at, to, ids };
    try {
      if (turn.no) throw new Error(turn.no);
      const { place, before } = turn, after = turn.after = await take(place);
      const skipped = new Set([...before.skipped, ...after.skipped]);
      const windows = tools.map(({ file, ...tool }) => file ? { ...tool, file: real(path.resolve(turn.cwd, file)).toLowerCase() } : tool);
      const short = windows.some(tool => tool.sure && !tool.undo && tool.from < before.done) || undefined;
      const late = new Set(short && before.fresh.filter(([, wrote]) => wrote >= turn.at).map(([name]) => name));
      let found = await changes(place, before.tree, after.tree);
      // What undo itself did is no change to undo.
      found = found.filter(({ path: name, now }) => turn.undone?.get(path.join(place.top, name).toLowerCase()) !== now);
      const old = new Set(found.map(change => change.was));
      for (const change of found) {
        if (skipped.has(change.path)) change.why = 'over 2 MB, it may hold keys, or it could not be read';
        else if (late.has(change.path)) change.why = 'a tool changed it before the picture was done';
        // Such as an .env that is not ignored any more. One that was only moved is in the picture under its old name.
        else if (!change.was && change.born < turn.at - 20 && !old.has(change.now)) change.why = 'it was there before, but not in the picture';
        else if (change.link) change.why = 'a link';
      }
      Object.assign(row, { dir: place.dir, top: place.top, windows, short, undid: [...turn.undone.keys()], changes: found.length > MOST ? [] : found, more: found.length > MOST ? found.length : undefined });
    } catch (error) { row.no = error.message; if (error.slow) slow.set(turn.cwd, error); }
    try { write(row); } catch { /* The disk is full or the folder is gone: as if there was no picture. */ }
  }
  return {
    turn({ session, end: ended, begin: started }) {
      const last = open.get(session);
      open.delete(session);
      if (last && ended) inTurn(session, () => end(last, ended));
      if (!started) return;
      const turn = { session, at: started.at, cwd: started.cwd, undone: new Map() };
      open.set(session, turn);
      inTurn(session, () => begin(turn, ended && last));
    },
    undone(session, files) { for (const [file, id] of files) open.get(session)?.undone.set(file.toLowerCase(), id); },
    async ready() {
      while (queues.size) await Promise.all(queues.values());
      return [...open.values()].map(({ session, at, place, cwd }) => ({ session, at, top: place?.top || cwd }));
    },
  };
}

if (parentPort && workerData?.pictures) {
  const pictures = keeper(workerData.pictures);
  parentPort.on('message', async ({ turn, undone, ready }) => {
    if (turn) pictures.turn(turn);
    if (undone) pictures.undone(undone.session, undone.files);
    if (ready) parentPort.postMessage({ ready, open: await pictures.ready() });
  });
}

module.exports = { placeOf, take, changes, blobs, idOf, inside, clean, keeper };
