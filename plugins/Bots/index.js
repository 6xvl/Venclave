const { engines, starters } = require('../_core/engines');
const { endpointOK } = require('./core/github');
const { asked, question } = require('./core/marks');
const { refresh } = require('./core/code');
const { redact } = require('./core/worker');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { bridge, attach } = require('../_core/bridge');
const { onPages } = require('../_core/pages');
const { manager } = require('../_core/chats');
const { bots } = require('./core/bots');
const { crews } = require('./core/crews');
const { tool, off } = require('./core/tool');

const PAGE = ['../_core/chatof.js', '../_core/icons.js', '../_core/titlebar.js', 'page/flat.js', 'page/spirits.js', 'page/sounds.js', 'page/view.js', 'page/map.js', 'page/main.js'];
const SOON = 2000;

function failure(code, message) { return Object.assign(new Error(message), { code }); }

function githubUrl(value) {
  if (typeof value !== 'string' || !value.startsWith('https://github.com/')) return;
  try {
    const url = new URL(value);
    if (url.origin === 'https://github.com' && !url.username && !url.password) return url.href;
  } catch {}
}

function plugin(exec = execFile, timers = globalThis) {
  let active;
  const commands = Object.fromEntries(['list', 'add', 'change', 'turn', 'look', 'remove', 'seen', 'rev'].map(name => [name, (...args) => {
    if (!active) throw Error(off);
    return active.api[name](...args);
  }]));
  return {
    commands,
    async start(ctx) {
      const dir = path.join(ctx.userDir, 'data', 'Bots');
      const warned = new Map();
      const get = (endpoint, signal, bot) => new Promise((resolve, reject) => {
        if (!endpointOK(endpoint)) return reject(new Error('That GitHub path is not allowed.'));
        const abort = () => child.kill();
        const many = asked(endpoint);
        const args = many ? ['graphql', '-f', `query=${question(many)}`] : ['--method', 'GET', endpoint];
        // gh sends its usage statistics through a program of its own, and that one opens a window.
        const child = exec('gh', ['api', '--hostname', 'github.com', ...args], {
          env: { ...process.env, GH_TELEMETRY: 'false' }, shell: false, windowsHide: true, timeout: 20000, maxBuffer: 32 * 1024 * 1024,
        }, (err, stdout, stderr) => {
          signal.removeEventListener('abort', abort);
          if (signal.aborted) return reject(failure('STOPPED', 'The bot stopped.'));
          if (err?.code === 'ENOENT') return reject(failure('GH_MISSING', `Install GitHub CLI (gh) to use ${bot.name}.`));
          if (err && /gh auth login|HTTP 401|bad credentials|not logged in/i.test(stderr || '')) {
            return reject(failure('GH_LOGIN', `Run gh auth login to sign in to GitHub for ${bot.name}.`));
          }
          // One pull request that is gone makes gh fail, and the others are in the answer all the same.
          if (err && !(many && !err.killed && stdout)) return reject(new Error(err.killed ? 'GitHub check timed out.' : 'Could not check GitHub.'));
          try { resolve(JSON.parse(stdout)); } catch { reject(new Error('GitHub returned invalid JSON.')); }
        });
        signal.addEventListener('abort', abort, { once: true });
      });
      const describe = ({ kind, repo, title }) => `${kind} in ${repo}: ${title}`;
      const tell = async ({ id, name }, events, errors, signal) => {
        const problem = errors.find(e => ['GH_MISSING', 'GH_LOGIN', 'BAD_NAME'].includes(e.code));
        if (events.length) {
          const url = events.map(event => githubUrl(event.url)).find(Boolean);
          state.pages?.one(`__VenclaveBots.sound('${events.some(e => e.kind === 'Failed run') ? 'worry' : 'news'}')`);
          await ctx.venclave.notice({
            type: url ? 'question' : 'note',
            title: events.length === 1 ? name : `${name}: ${events.length} events`,
            text: redact(events.slice(0, 3).map(describe).join('\n')).slice(0, 400),
            buttons: url ? ['Open'] : [],
          }, async answer => {
            if (active === state && !signal.aborted && state.api.list().some(b => b.id === id) && url && answer === 'Open') {
              try { await ctx.electron.shell.openExternal(url); } catch { ctx.log(`${name} could not open GitHub.`); }
            }
          });
        } else if (problem && problem.code !== warned.get(id)) {
          await ctx.venclave.notice({ type: 'problem', title: `${name} can't check GitHub`, text: 'Check GitHub setup and try again.' });
          if (!signal.aborted) warned.set(id, problem.code);
        } else if (!problem && !errors.length) warned.delete(id);
      };
      // Claude asks before it works in a new folder. The bots' own one is asked about once, for all of them.
      const api = bots({ dir, notice: (title, text) => ctx.venclave.notice({ type: 'note', title, text: redact(text) }).catch(() => {}), get, refresh, modules: ctx.modules || require('module')._cache, tell, timers, soon: SOON, app: () => manager(ctx.modules || require('module')._cache) });
      const open = url => { const it = githubUrl(url); if (it && api.list().some(b => b.found.some(f => f.url === url))) ctx.electron.shell.openExternal(it); };
      const onShow = async () => !!await state.pages?.one("(__ClaudePluginsV2.open('bots'), true)");
      const gateway = bridge(async (url, res, body) => {
        if (url.pathname === '/crew' && active === state && state.crews) return res.writeHead(state.crews.take(body) ? 204 : 400).end();
        if (url.pathname !== '/bots') return res.writeHead(404).end();
        let input;
        try { input = JSON.parse(url.searchParams.get('input')); }
        catch { return res.end('Supply a Bots command.'); }
        res.end(await tool(active === state ? api : null, onShow, input, globalThis, url.searchParams.get('mode')));
      });
      const state = active = { api, gateway, mine: [] };
      state.close = () => api.stop();
      state.detachClose = () => ctx.electron.app?.removeListener?.('before-quit', state.close);
      ctx.electron.app?.once?.('before-quit', state.close);
      // What the page asks for. Every answer goes back to the window that asked.
      const run = async ({ do: what, id, on, url, name, projects, watch, skip, minutes, code, mine, perDay, answers, wakes, ids, may, place, job }) => {
        if (what === 'write') {
          const result = api.run(id, { job, page: true });
          if (!result.startsWith('The bot started')) throw Error(result);
          return;
        }
        if (what === 'add') return api.add({ name, projects, watch, skip, minutes, code, mine, perDay }).id;
        if (what === 'change') return void api.change(id, { ...(may !== undefined && { may }), ...(place !== undefined && { place }), ...(answers && { answers }), ...(wakes !== undefined && { wakes }), ...(name && { name }), ...(projects && { projects }), ...(watch !== undefined && { watch }), ...(skip !== undefined && { skip }), ...(minutes && { minutes }), ...(code !== undefined && { code }), ...(mine !== undefined && { mine }), ...(perDay !== undefined && { perDay }) });
        if (what === 'turn') return void api.turn(id, on === true);
        if (what === 'look') return void api.look(id);
        if (what === 'remove') return void api.remove(id);
        if (what === 'dismiss') return void api.dismiss(id, Array.isArray(ids) ? ids : []);
        if (what === 'restart') return void api.restart(id);
        if (what === 'seen') return void api.seen(id);
        if (what === 'open') return void open(url);
        if (what === 'chats') return;
        if (what === 'mine') state.mine = (await get('user/repos?affiliation=owner&sort=pushed&per_page=6', state.over.signal, { name: 'Bots' })).filter(r => !r.archived).map(r => r.full_name);
      };
      state.over = new AbortController();
      try {
        await gateway.listen();
        if (active !== state) return;
        fs.cpSync(path.join(__dirname, 'engine'), dir, { recursive: true });
        gateway.publish(dir);
        if (await ctx.venclave.setting?.('crews') === true && active === state) {
          state.crews = crews(path.join(dir, 'crews'));
          // Outside the plugin's own folder, where writing the address would reload it.
          const guide = path.join(ctx.userDir, 'data', 'BotsCrew');
          fs.cpSync(path.join(ctx.pluginDir || __dirname, 'crew'), guide, { recursive: true });
          gateway.publish(guide);
          if (ctx.electron.MessageChannelMain) state.uncrew = engines(starters(ctx.electron, ctx.modules || require('module')._cache), () => null, null,
            guide, { CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: '1' });
        }
        if (!ctx.electron.app) return;   // a test without windows
        state.detach = attach(ctx.electron, ctx.modules || process.mainModule.require('module')._cache, dir);
        let app;
        const loaded = () => ctx.modules || process.mainModule.require('module')._cache;
        const found = () => app ||= manager(loaded());
        const seen = () => state.crews?.list(found());
        const watching = new WeakMap();   // window > the chat whose crew it shows
        const take = (...args) => `__VenclaveBots.take(${args.map(a => JSON.stringify(a)).join(', ')})`;
        // Claude's own way to go to a chat, as ChatSearch does it.
        const go = (wc, chat) => {
          const id = state.crews.local(found(), chat);
          if (!id) return;
          for (const m of Object.values(loaded())) {
            try { if (typeof m.exports?.Navigation?.getDispatcher === 'function') return void m.exports.Navigation.getDispatcher(wc).dispatchNavigate('/epitaxy/' + id); } catch {}
          }
        };
        const sounds = await ctx.venclave.setting('sounds'), now = () => JSON.stringify({ bots: api.list(), mine: state.mine, chats: api.chats(), places: api.places(), sounds: sounds !== false, crews: seen() });
        if (active !== state) return;
        state.pages = onPages(ctx, PAGE.map(f => fs.readFileSync(path.join(__dirname, f), 'utf8')).join('\n'), '__VenclaveBots', async (command, wc) => {
          if (command.do === 'crew' || command.do === 'chat') {
            if (!state.crews) return;
            if (command.do === 'chat') return void go(wc, String(command.id));
            watching.set(wc, String(command.id));
            return take({ crews: seen(), crew: state.crews.one(found(), watching.get(wc)) }, { n: command.n });
          }
          let id, error;
          try { id = await run(command); } catch (err) { error = command.do === 'mine' ? '' : command.do === 'write' ? err.message : 'That bot command could not be completed.'; }
          return `__VenclaveBots.take(${now()}, ${JSON.stringify({ n: command.n, id, error })})`;
        }, wc => { watching.delete(wc); return `__VenclaveBots.take(${now()})`; });
        const marks = list => new Map(list?.map(c => [c.chat, [state.crews.rev(c.chat), c.live, c.title].join()]));
        let told = api.rev(), had = marks(seen());
        state.watch = setInterval(() => {
          if (api.rev() !== told) { told = api.rev(); state.pages.all(`__VenclaveBots.take(${now()})`); }
          if (!state.crews) return;
          const crews = seen(), has = marks(crews);
          const changed = new Set([...had.keys(), ...has.keys()].filter(chat => had.get(chat) !== has.get(chat)));
          if (!changed.size) return;
          had = has;
          state.pages.all(wc => take({ crews, ...(changed.has(watching.get(wc)) && { crew: state.crews.one(found(), watching.get(wc)) }) }));
        }, 300);
        state.watch.unref?.();
      } catch (err) {
        if (active === state) this.stop();
        throw err;
      }
    },
    stop() {
      const state = active;
      active = null;
      if (!state) return;
      clearInterval(state.watch);
      state.over.abort();
      state.pages?.leave();
      state.detach?.();
      state.uncrew?.();
      state.detachClose?.();
      state.api.stop();
      state.gateway.stop();
    },
  };
}

module.exports = { ...plugin(), plugin };
