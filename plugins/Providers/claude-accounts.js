const fs = require('fs'), path = require('path'), child = require('child_process');
const { promisify } = require('util');
const run = promisify(child.execFile);
const account = /^claude-([2-9]|[1-9]\d+)$/;
const { safeArgs, protect, override } = require('./account-stream');
const { wrap } = require('../_core/Claude/App/engines');
const system = /^(PATH|PATHEXT|SystemRoot|SystemDrive|WINDIR|ComSpec|TEMP|TMP|USERPROFILE|HOMEDRIVE|HOMEPATH|HOME|APPDATA|LOCALAPPDATA|ProgramFiles(?:\(x86\))?|ProgramData|USERNAME|USERDOMAIN|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|OS|LANG|VENCLAVE_\w+)$/i;

// Only with all of these does the engine ask the app for a login that serves Remote Control only. What else it asks for gets no answer, see `watch`.
const remote = Object.entries({ CLAUDE_CODE_SDK_HAS_SESSIONS_OAUTH_REFRESH: '1', CLAUDE_CODE_SDK_HAS_QUIET_SESSIONS_ASK: '1', CLAUDE_CODE_SDK_HAS_OAUTH_REFRESH: '1', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' });

// Select by name before accessing any values. In particular, don't inherit the desktop login or its gateway.
function environment(folder, env = process.env) {
  const clean = folder ? { CLAUDE_CONFIG_DIR: folder } : {};
  for (const key of Object.keys(env)) if (system.test(key)) clean[key] = env[key];
  return clean;
}

function accounts(home, records, command, reserved = () => false, report, handed = () => '') {
  const normal = path.join(home, '.claude');
  const folderOf = id => path.join(home, '.' + id);
  const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
  // The app lists a new chat without its connection until the first message is answered, and that message waits for our check.
  // So each engine gets the connection of the very call that started it, never one looked up by a chat number.
  // It counts only while that call runs, for its own chat and account, and once.
  let call;
  function watch(app) {
    const undo = [wrap(app.sessionQuerySpawner || {}, 'spawnSessionQuery', was => function (...all) {
      const options = all[2] || {}, outer = call, mine = call = { options };
      const ask = options.getOAuthToken;
      // Remote Control stays with the desktop's account, so the phone keeps the chat. Its login never answers for messages.
      if (account.test(String(options.model).split(':')[0]) && typeof ask === 'function') {
        const only = async request => /^sessions(?:_quiet)?$/.test(request?.kind) ? ask(request) : null;
        options.getOAuthToken = only;
        mine.remote = options.getOAuthToken === only;   // not in locked options, and then nothing is handed over
      }
      try { return mine.query = was.apply(this, all); } finally { call = outer; }
    })];
    // The app takes a refused login for its own and throws that away, and then the person has to sign in again. In these chats it was never its own.
    const keeper = app.cliOAuthTokenKeeper;
    try {
      if (typeof keeper?.invalidateRejectedCcdToken === 'function') undo.push(wrap(keeper, 'invalidateRejectedCcdToken', was => function (chat, ...rest) {
        return account.test(String(chat?.model).split(':')[0]) ? Promise.resolve() : was.call(this, chat, ...rest);
      }));
    } catch (e) { undo.forEach(f => f()); throw e; }
    return () => undo.forEach(f => f());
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
  async function status(id) {
    const dir = folder(id);
    if (!dir) return { state: 'missing' };
    try {
      const [file, ...args] = command();
      const { stdout } = await run(file, [...args, 'auth', 'status'], options(dir)).catch(e => ({ stdout: e.stdout }));
      return parse(stdout, dir);
    } catch { return { state: 'unknown' }; }
  }
  // `make`: a login to hand over at the start, which this window shows once. So it stays open.
  async function login(id, make) {
    const dir = folder(id);
    if (!dir) throw Error('This account folder is missing or switched off.');
    const [file] = command();
    if (!path.isAbsolute(file) || /["\r\n]/.test(file)) throw Error('Invalid Claude Code path.');
    const env = environment(dir);
    // Give the CLI its own console, not the desktop app's input or output.
    const win = child.spawn(path.join(process.env.SystemRoot, 'System32', 'cmd.exe'), ['/d', '/c', make ? 'start "" cmd /d /k ""%VENCLAVE_LOGIN_PROGRAM%" setup-token"' : 'start "" "%VENCLAVE_LOGIN_PROGRAM%" auth login'], {
      windowsVerbatimArguments: true, cwd: dir, env: { ...env, VENCLAVE_LOGIN_PROGRAM: file }, stdio: 'ignore', windowsHide: false,
    });
    await new Promise((resolve, reject) => {
      const fail = () => reject(Error('Could not open Claude Code.'));
      win.once('error', fail).once('exit', code => code === 0 ? resolve() : fail());
    });
  }
  async function verify(file, env, dir, cwd, sources) {
    const [exe, ...args] = command(file);
    const check = async (env, at = home, flags = []) => JSON.parse((await run(exe, [...args, ...flags, 'auth', 'status'], { ...options(at), env })).stdout);
    const [chat, own, first] = await Promise.all([check(env, cwd, sources === undefined ? [] : ['--setting-sources', sources]), check(environment(dir, env)), check(environment(null, env))]);
    // By the stored logins, not by `orgId`: that comes from settings both accounts share, where a run on either leaves its own.
    const [mine, account, desktop] = [chat, own, first].map(v => typeof v.storedLoginOrganizationUuid === 'string' && v.storedLoginOrganizationUuid.trim());
    return [chat, own, first].every(v => v.loggedIn === true && v.authMethod === 'claude.ai') && !!mine && !!desktop && mine === account && mine !== desktop;
  }
  function settingsOverride(cwd, sources) {
    const enabled = new Set((sources ?? 'user,project,local').split(','));
    const files = enabled.has('user') ? [path.join(normal, 'settings.json')] : [];
    for (let at = cwd; ; at = path.dirname(at)) {
      if (enabled.has('project') && path.relative(home, at)) files.push(path.join(at, '.claude', 'settings.json'));
      if (enabled.has('local')) files.push(path.join(at, '.claude', 'settings.local.json'));
      if (!path.relative(home, at) || stat(path.join(at, '.git')) || at === path.dirname(at)) break;
    }
    const managed = 'C:/Program Files/ClaudeCode';
    const parts = path.join(managed, 'managed-settings.d');
    files.push(path.join(managed, 'managed-settings.json'));
    if (stat(parts)) for (const name of fs.readdirSync(parts)) {
      if (!name.startsWith('.') && name.endsWith('.json')) files.push(path.join(parts, name));
    }
    for (const file of files) {
      if (!stat(file)) continue;
      const key = override(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
      if (key) return key;
    }
  }
  function start(id, args, env, file, cwd) {
    const dir = folder(id);
    if (!dir) throw Error('This Claude account is off or its folder is missing. Pick another account.');
    let key;
    const safe = safeArgs(args, name => { key = name; });
    if (!key && (args.filter(a => /^--model(?:=|$)/.test(a)).length !== 1 || !safe))
      throw Error('A login or address in the launch settings could override this Claude account. Nothing started.');
    const formats = args.filter(a => /^--input-format(?:=|$)/.test(a));
    const stream = formats.length === 1 && (formats[0] === '--input-format=stream-json' ||
      (formats[0] === '--input-format' && args[args.indexOf(formats[0]) + 1] === 'stream-json'));
    const flag = args.findIndex(a => /^--(?:session-id|resume)(?:=|$)/.test(a));
    const session = flag >= 0 && (args[flag].split('=')[1] || args[flag + 1]);
    const own = session && stream && claim(id, session);
    if (!own)
      throw Error('Cannot check the desktop login for this chat. Nothing started.');
    if (!cwd || typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw Error('Cannot check this chat’s working folder. Nothing started.');
    const flags = args.filter(a => /^--setting-sources(?:=|$)/.test(a));
    const sources = flags[0] === '--setting-sources' ? args[args.indexOf(flags[0]) + 1] : flags[0]?.slice('--setting-sources='.length);
    if (flags.length && (flags.length > 1 || sources == null || !/^(?:(?:user|project|local)(?:,(?:user|project|local))*)?$/.test(sources)))
      throw Error('Cannot verify Claude settings sources. Nothing started.');
    try { key ||= settingsOverride(path.resolve(cwd), sources); }
    catch { throw Error('Cannot read Claude settings. Nothing started.'); }
    if (key) throw Error(`Claude settings: ${key} could override this account. Nothing started.`);
    const modelAt = args.findIndex(a => /^--model(?:=|$)/.test(a));
    const launch = args.slice();
    const index = args[modelAt] === '--model' ? modelAt + 1 : modelAt;
    launch[index] = args[index].replace(id + ':', '');
    const clean = { ...environment(null, env), CLAUDE_SECURESTORAGE_CONFIG_DIR: dir };
    const launchEnv = { ...clean };
    // The engine asks for a separate Remote Control login only when its own one is handed over. Without one all stays as it was.
    const login = own.remote && remote.every(([key, value]) => env[key] === value) ? handed(id) : '';
    if (login) Object.assign(launchEnv, Object.fromEntries(remote), { CLAUDE_CODE_OAUTH_TOKEN: login });
    const attach = (proc => {
      if (!proc.stdin?.write || !proc.stdin.end) throw Error('Cannot filter the desktop login. This chat stopped.');
      protect(proc, () => own.query, () => verify(file, clean, dir, cwd, sources), report, !!login);
    });
    return { args: launch, env: launchEnv, attach };
  }
  return { add, status, login, start, watch };
}
module.exports = { accounts };
