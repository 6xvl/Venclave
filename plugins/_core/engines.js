// How Claude's app starts a chat's engine and changes its model, for all who step in there: Providers, SmartRouter and ProviderGuard.
//   chats     the person picks another model: the same chat goes on, with an engine started for that provider. A chat starts a
//             helper chat: any provider's model may do it, not only a cheaper Claude
//   engines   the engine starts: with another provider it talks to the router instead of Claude
const fs = require('fs'), path = require('path');
const { recall } = require('./recall');
const { manager, give } = require('./Claude/App/chats');

const HIDDEN = /^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|ANTHROPIC_CUSTOM_HEADERS)/i;   // model API credentials and address; keep Claude's OAuth login so voice can be offered
// Claude's app starts engines like this itself when a company uses another provider. As "claude-desktop" the engine prefers
// Claude's login over the router's key, also one the app sends it later.
const OTHERS = { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop-3p', ENABLE_TOOL_SEARCH: 'true' };

// Puts `make(was)` in the place of a method and gives back how to undo it, also when another plugin has wrapped it since.
const retired = new WeakMap();
function wrap(owner, name, make) {
  const own = Object.hasOwn(owner, name), was = owner[name];
  if (typeof was !== 'function') throw new Error(`Claude has no ${name} any more`);
  const made = make(was);
  let live = true;
  const now = owner[name] = function (...all) { return (live ? made : was).apply(this, all); };
  return () => {
    live = false;
    retired.set(now, { own, was });
    if (owner[name] !== now) return;
    let prior = retired.get(now);
    while (retired.has(prior.was)) prior = retired.get(prior.was);
    if (prior.own) owner[name] = prior.was; else delete owner[name];
  };
}

// With `adds` the list only gets more, so that it can be under another one.
function chats(app, providerOf, models, adds = false) {
  const settings = app.sessionModelSettings;
  if (!settings || typeof settings.childModel !== 'function' || typeof app.applyModelByRestart !== 'function') throw new Error('Claude switches models in another way now');
  // Claude takes only models that are on its list, and gets a new list from the page now and then.
  const listed = ids => [...new Set([...(adds ? ids : ids.filter(id => !providerOf(id))), ...models()])];
  const undo = [
    wrap(app, 'setAvailableCodeModels', was => function (ids) { return was.call(this, listed(ids)); }),
    wrap(settings, 'setModel', was => async function (id, model, ...more) {
      const chat = this.deps.getSession(id);
      if (!chat || (providerOf(chat.model) === providerOf(model) && !account.test(model))) return was.call(this, id, model, ...more);
      if (chat.backend && chat.backend.kind !== 'local') throw new Error('Other providers work only in chats on this PC.');
      if (await app.applyModelByRestart(id, model) === 'busy') throw new Error('This chat is still working. Switch to the other provider when it is done.');
    }),
    wrap(settings, 'childModel', was => function (chat, start) {
      const { model } = start;
      return model && providerOf(model) !== providerOf(chat.model) && app.availableCodeModelIds.includes(model) ? model : was.call(this, chat, start);
    }),
  ];
  app.availableCodeModelIds = listed(app.availableCodeModelIds);
  const off = () => { undo.forEach(f => f()); if (adds) return; const ours = new Set(models()), used = new Set([...(app.sessions || new Map()).values()].map(c => c.model)); app.availableCodeModelIds = app.availableCodeModelIds.filter(id => !ours.has(id) || used.has(id)); };   // a chat's own model has to stay, or the app puts another in its place
  return { off, refresh: () => { app.availableCodeModelIds = listed(app.availableCodeModelIds); } };
}

function modelOf(args) {
  const at = args.indexOf('--model');
  return at >= 0 ? args[at + 1] : (args.find(a => String(a).startsWith('--model=')) || '').slice(8);
}

// Windows takes one line for a program and its arguments, and the environment as sorted lines of NAME=value.
const wordsOf = line => (String(line).match(/(?:[^\s"]|"(?:\\.|[^"\\])*")+/g) || []).map(w => w.replace(/(\\*)"/g, (_, slashes) => '\\'.repeat(slashes.length >> 1) + (slashes.length % 2 ? '"' : '')));
const quoted = word => /^[^\s"]+$/.test(word) ? word : '"' + word.replace(/(\\*)("|$)/g, (_, slashes, end) => slashes + slashes + (end && '\\"')) + '"';
const objectOf = lines => Object.fromEntries(lines.map(l => { const at = l.indexOf('=', 1); return [l.slice(0, at), l.slice(at + 1)]; }));
const linesOf = env => Object.entries(env).filter(([, v]) => v !== undefined).map(([k, v]) => [k.toUpperCase(), `${k}=${v}`]).sort(([a], [b]) => a < b ? -1 : 1).map(([, l]) => l);

function nativeInput(callback, attach) {
  const net = require('node:net');
  return function (event, ...rest) {
    if (!event?.process) return callback.call(this, event, ...rest);
    const { pid, stdin } = event.process, original = net.Socket;
    let attached = false, finished = false;
    const refuse = () => { throw Error('Cannot filter the desktop login. This chat stopped.'); };
    const proxy = new Proxy(original, { construct(target, args, type) {
      const socket = Reflect.construct(target, args, type);
      if (args[0]?.fd === stdin) {
        if (attached) refuse();
        attach({ stdin: socket, kill: () => { if (!socket.destroyed) process.kill(pid); }, once: (_, fn) => socket.once('close', fn) });
        attached = true;
      }
      return socket;
    } });
    try {
      if (!Number.isInteger(stdin) || !Reflect.set(net, 'Socket', proxy) || net.Socket !== proxy) refuse();
      const result = callback.call(this, event, ...rest);
      if (!attached) refuse();
      finished = true;
      return result;
    } finally {
      if (net.Socket === proxy) net.Socket = original;
      if (!finished) try { process.kill(pid); } catch {}
    }
  };
}

// Claude's app has three ways to start an engine, and picks one by the system and its own switches:
//   native.startProcess     its own code for Windows
//   postMessage of `ports`  a message to a thread or a process that starts it
//   childProcess.spawn      what is left
// Without a `guide` only the chats with other providers are touched. A guide goes to open chats too, unless `more` supplies new-engine-only environment.
let accountStarters = 0;
const account = /^claude-\d+:/;
function engines({ childProcess, ports = [], native, app }, providerOf, envOf, guide, more, startAccount) {
  if (guide && !fs.existsSync(path.join(guide, '.claude-plugin', 'plugin.json'))) throw new Error(`${guide} has no .claude-plugin/plugin.json, so Claude would skip it`);
  // A chat on a further Claude account is for the one that has `startAccount`. The others add their part or let it pass, whoever was
  // switched on last, and without such a one it doesn't start.
  const separateFor = model => account.test(model) && (!!startAccount || (!guide && !accountStarters));
  const ours = (file, args, env, direct = false, cwd) => {
    if (!/claude-code[\\/].*claude(\.exe)?$/i.test(String(file)) || !Array.isArray(args)) return null;
    const model = modelOf(args);
    if (separateFor(model)) {
      if (!direct) throw Error('This chat can receive the desktop login after launch. To keep the accounts separate, it did not start.');
      if (!/^claude-\d+:[\w.\[\]-]+$/.test(model)) throw Error('Unknown Claude account model. Nothing started.');
      if (!startAccount) throw Error('Turn on Providers to use this Claude account. Nothing started.');
      const it = startAccount(model.split(':')[0], args, env, file, cwd);
      return guide ? { ...it, args: [...it.args, '--plugin-dir', guide], env: { ...it.env, VENCLAVE_ENGINE: file } } : it;
    }
    if (!args.includes('stream-json') || args.includes(guide) || (account.test(model) && !guide)) return null;
    const provider = providerOf(model);
    if (!guide && (!provider || (env.ANTHROPIC_AUTH_TOKEN && env.ANTHROPIC_AUTH_TOKEN === envOf(provider, model).ANTHROPIC_AUTH_TOKEN))) return null;   // it goes to us already
    const clean = provider ? { ...Object.fromEntries(Object.entries(env).filter(([k]) => !HIDDEN.test(k))), ...OTHERS, ...envOf(provider, model) } : env;
    if (env.VENCLAVE_BOT === '1') return provider ? { args, env: clean } : null;
    const extra = provider && guide && recall(args);
    return { args: [...args, ...(guide ? ['--plugin-dir', guide] : []), ...(extra ? ['--plugin-dir', extra.folder] : [])], env: { ...clean, ...more, ...extra?.env, VENCLAVE_ENGINE: file } };
  };
  const undo = [wrap(childProcess, 'spawn', was => function (file, args, options) {
    const it = ours(file, args, options?.env || process.env, true, options?.cwd);
    if (!it) return was.apply(this, arguments);
    if (it.attach && options?.shell) throw Error('Cannot isolate this Claude account in a shell.');
    const proc = was.call(this, file, it.args, { ...options, env: it.env });
    if (it.attach) {
      try { it.attach(proc); } catch (e) { proc.kill?.(); throw e; }
    }
    return proc;
  }), ...ports.map(port => wrap(port, 'postMessage', was => function (message, ...more) {
    const it = message && message.type === 'spawn' && ours(message.command, message.args, message.env || process.env);
    return was.call(this, it ? { ...message, args: it.args, env: it.env } : message, ...more);
  }))];
  if (native && typeof native.startProcess === 'function') undo.push(wrap(native, 'startProcess', was => function (start, ...more) {
    if (!start || !Array.isArray(start.environment)) return was.call(this, start, ...more);
    const args = wordsOf(start.commandLine).slice(1);
    const separate = separateFor(modelOf(args));
    const it = ours(start.program, args, objectOf(start.environment), separate, start.folder);
    if (separate) {
      if (!it?.attach || typeof more[0] !== 'function') throw Error('Cannot filter the desktop login. Nothing started.');
      more[0] = nativeInput(more[0], it.attach);
      return was.call(this, { ...start, commandLine: [start.program, ...it.args].map(quoted).join(' '), environment: linesOf(it.env) }, ...more);
    }
    return was.call(this, it ? { ...start, commandLine: `${start.commandLine} ${it.args.slice(args.length).map(quoted).join(' ')}`, environment: linesOf(it.env) } : start, ...more);
  }));
  if (guide && app && !more) undo.push(give(app, guide));
  if (startAccount) { accountStarters++; undo.push(() => { accountStarters--; }); }
  return () => undo.forEach(f => f());
}

// What Claude's app can start an engine with, see `engines`.
function starters({ MessageChannelMain }, modules) {
  const { port1, port2 } = new MessageChannelMain(), port = Object.getPrototypeOf(port1);
  port1.close(); port2.close();
  const native = Object.entries(modules).find(([file]) => /claude-native[^\\/]*\.node$/.test(file));
  return { childProcess: process.mainModule.require('child_process'), ports: [process.mainModule.require('worker_threads').Worker.prototype, port], native: native && native[1].exports, app: () => manager(modules) };
}

module.exports = { OTHERS, wrap, chats, engines, starters };
