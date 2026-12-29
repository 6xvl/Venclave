const fs = require('fs'), path = require('path'), child = require('child_process');
const { promisify } = require('util');
const run = promisify(child.execFile);
const account = /^claude-([2-9]|[1-9]\d+)$/;
const { safeArgs, protect } = require('./account-stream');
const { wrap } = require('../_core/engines');
const system = /^(PATH|PATHEXT|SystemRoot|SystemDrive|WINDIR|ComSpec|TEMP|TMP|USERPROFILE|HOMEDRIVE|HOMEPATH|HOME|APPDATA|LOCALAPPDATA|ProgramFiles(?:\(x86\))?|ProgramData|USERNAME|USERDOMAIN|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|OS|LANG)$/i;

// Select by name before accessing any values. In particular, don't inherit the desktop login or its gateway.
function environment(folder, env = process.env) {
  const clean = { CLAUDE_CONFIG_DIR: folder };
  for (const key of Object.keys(env)) if (system.test(key)) clean[key] = env[key];
  return clean;
}

function accounts(home, records, command, reserved = () => false, report) {
  const normal = path.join(home, '.claude');
  const folderOf = id => path.join(home, '.' + id);
  const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
  // The app lists a new chat without its connection until the first message is answered, and that message waits for our check.
  // So each engine gets the connection of the very call that started it, never one looked up by a chat number.
  // It counts only while that call runs, for its own chat and account, and once.
  let call;
  function watch(app) {
    return wrap(app.sessionQuerySpawner || {}, 'spawnSessionQuery', was => function (...all) {
      const outer = call, mine = call = { options: all[2] || {} };
      try { return mine.query = was.apply(this, all); } finally { call = outer; }
    });
  }
  function claim(id, session) {
    const { model, sessionId, resume } = call?.options || {};
    if (call?.used || String(model).split(':')[0] !== id || ![sessionId, resume].includes(session)) return;
    call.used = true;
    return call;
  }
  function add(name) {
    if (!/^[\p{L}\p{N}][\p{L}\p{N} ._+&()'-]{0,39}$/u.test(name)) throw Error('Choose a short account name starting with a letter or number.');
    let n = 2;
    while (reserved(`claude-${n}`) || records.read(`claude-${n}`) || stat(folderOf(`claude-${n}`))) n++;
    const id = `claude-${n}`, folder = folderOf(id);
    fs.mkdirSync(folder);
    const projects = path.join(normal, 'projects');
    fs.mkdirSync(projects, { recursive: true });
    for (const part of ['projects', 'skills', 'agents', 'rules']) {
      const source = path.join(normal, part), dest = path.join(folder, part);
      if (stat(source)?.isDirectory() && !stat(dest)) fs.symlinkSync(source, dest, 'junction');
    }
    records.write(id, { name, folder, provider: 'claude' });
    return id;
  }
  function folder(id) {
    if (!account.test(id)) return;
    const r = records.read(id);
    if (r?.provider === 'claude' && r.enabled !== false && r.folder === folderOf(id) && stat(r.folder)?.isDirectory()) return r.folder;
  }
  function parse(text, dir) {
    const data = JSON.parse(text);
    if (data.configDirectory && path.relative(dir, data.configDirectory)) return { state: 'unknown' };
    if (data.loggedIn === false) return { state: 'login' };
    if (data.loggedIn !== true || /api.?key/i.test(data.authMethod)) return { state: 'unknown' };
    const detail = [data.email, data.subscriptionType, data.plan].filter(v => typeof v === 'string' && /^[^\x00-\x1f]{1,160}$/.test(v));
    return { state: 'ready', detail: detail.join(' · ') };
  }
  const options = dir => ({ cwd: dir, env: environment(dir), windowsHide: true, encoding: 'utf8', timeout: 5000, maxBuffer: 32768 });
  async function status(id, emailOnly = false) {
    const dir = folder(id);
    if (!dir) return { state: 'missing' };
    try {
      const [file, ...args] = command();
      const { stdout } = await run(file, [...args, 'auth', 'status'], options(dir)).catch(e => ({ stdout: e.stdout }));
      const result = parse(stdout, dir);
      if (emailOnly) return result.state === 'ready' && JSON.parse(stdout).email;
      return result;
    } catch { return { state: 'unknown' }; }
  }
  async function login(id) {
    const dir = folder(id);
    if (!dir) throw Error('This account folder is missing or switched off.');
    const [file] = command();
    if (!path.isAbsolute(file) || /["\r\n]/.test(file)) throw Error('Invalid Claude Code path.');
    const env = environment(dir);
    // Give the CLI its own console, not the desktop app's input or output.
    const win = child.spawn(path.join(process.env.SystemRoot, 'System32', 'cmd.exe'), ['/d', '/c', 'start "" "%VENCLAVE_LOGIN_PROGRAM%" auth login'], {
      windowsVerbatimArguments: true, cwd: dir, env: { ...env, VENCLAVE_LOGIN_PROGRAM: file }, stdio: 'ignore', windowsHide: false,
    });
    await new Promise((resolve, reject) => {
      const fail = () => reject(Error('Could not open Claude Code.'));
      win.once('error', fail).once('exit', code => code === 0 ? resolve() : fail());
    });
  }
  function start(id, args, env) {
    const dir = folder(id);
    if (!dir) throw Error('This Claude account is off or its folder is missing. Pick another account.');
    const projects = path.join(dir, 'projects');
    if (!stat(projects)?.isSymbolicLink() || path.relative(fs.realpathSync(projects), fs.realpathSync(path.join(normal, 'projects')))) throw Error('The projects link is missing or changed. Nothing started.');
    if (args.filter(a => /^--model(?:=|$)/.test(a)).length !== 1 || !safeArgs(args))
      throw Error('A login or address in the launch settings could override this Claude account. Nothing started.');
    const formats = args.filter(a => /^--input-format(?:=|$)/.test(a));
    const stream = formats.length === 1 && (formats[0] === '--input-format=stream-json' ||
      (formats[0] === '--input-format' && args[args.indexOf(formats[0]) + 1] === 'stream-json'));
    const flag = args.findIndex(a => /^--(?:session-id|resume)(?:=|$)/.test(a));
    const session = flag >= 0 && (args[flag].split('=')[1] || args[flag + 1]);
    const own = session && stream && claim(id, session);
    if (!own)
      throw Error('Cannot check the desktop login for this chat. Nothing started.');
    const modelAt = args.findIndex(a => /^--model(?:=|$)/.test(a));
    const launch = args.slice();
    const index = args[modelAt] === '--model' ? modelAt + 1 : modelAt;
    launch[index] = args[index].replace(id + ':', '');
    const attach = (proc => {
      if (!proc.stdin?.write || !proc.stdin.end) throw Error('Cannot filter the desktop login. This chat stopped.');
      protect(proc, () => own.query, () => status(id, true), report);
    });
    return { args: launch, env: environment(dir, env), attach };
  }
  return { add, status, login, start, watch };
}
module.exports = { accounts };
