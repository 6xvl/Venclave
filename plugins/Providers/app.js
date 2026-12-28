const { recall } = require('../_core/recall');
// The three places in Claude's app where it matters whose model a chat uses.
//   setModel    the person picks another model: the same chat goes on, with an engine started for that provider
//   childModel  a chat starts a helper chat: any provider's model may do it, not only a cheaper Claude
//   spawn       the engine starts: with another provider it talks to the router instead of Claude
const fs = require('fs'), path = require('path');
const { manager } = require('../_core/chats');

const HIDDEN = /^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|ANTHROPIC_CUSTOM_HEADERS)/i;   // model API credentials and address; keep Claude's OAuth login so voice can be offered
// Claude's app starts engines like this itself when a company uses another provider. As "claude-desktop" the engine prefers
// Claude's login over the router's key, also one the app sends it later.
const OTHERS = { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop-3p', ENABLE_TOOL_SEARCH: 'true' };

// Puts `make(was)` in the place of a method and gives back how to undo it, also when another plugin has wrapped it since.
function wrap(owner, name, make) {
  const own = Object.hasOwn(owner, name), was = owner[name];
  if (typeof was !== 'function') throw new Error(`Claude has no ${name} any more`);
  const made = make(was);
  let live = true;
  const now = owner[name] = function (...all) { return (live ? made : was).apply(this, all); };
  return () => { live = false; if (owner[name] !== now) return; if (own) owner[name] = was; else delete owner[name]; };
}

function chats(app, providerOf, models) {
  const settings = app.sessionModelSettings;
  if (!settings || typeof settings.childModel !== 'function' || typeof app.applyModelByRestart !== 'function') throw new Error('Claude switches models in another way now');
  // Claude takes only models that are on its list, and gets a new list from the page now and then.
  const listed = ids => [...new Set([...ids, ...models()])];
  const undo = [
    wrap(app, 'setAvailableCodeModels', was => function (ids) { return was.call(this, listed(ids)); }),
    wrap(settings, 'setModel', was => async function (id, model, ...more) {
      const chat = this.deps.getSession(id);
      if (!chat || providerOf(chat.model) === providerOf(model)) return was.call(this, id, model, ...more);
      if (chat.backend && chat.backend.kind !== 'local') throw new Error('Other providers work only in chats on this PC.');
      if (await app.applyModelByRestart(id, model) === 'busy') throw new Error('This chat is still working. Switch to the other provider when it is done.');
    }),
    wrap(settings, 'childModel', was => function (chat, start) {
      const { model } = start;
      return model && providerOf(model) !== providerOf(chat.model) && app.availableCodeModelIds.includes(model) ? model : was.call(this, chat, start);
    }),
  ];
  app.availableCodeModelIds = listed(app.availableCodeModelIds);
  const off = () => { undo.forEach(f => f()); const ours = new Set(models()); app.availableCodeModelIds = app.availableCodeModelIds.filter(id => !ours.has(id)); };
  return { off, refresh: () => { app.availableCodeModelIds = listed(app.availableCodeModelIds); } };
}

// The models of the chats from the last 30 days, the one with the most turns first.
function mostUsed(app) {
  const since = Date.now() - 30 * 24 * 60 * 60 * 1000, turns = new Map();
  for (const { model, completedTurns, lastActivityAt } of app.sessions.values()) {
    if (model && lastActivityAt > since) turns.set(model, (turns.get(model) || 0) + (completedTurns || 1));
  }
  return [...turns].sort((a, b) => b[1] - a[1]).map(([model]) => model);
}

function modelOf(args) {
  const at = args.indexOf('--model');
  return at >= 0 ? args[at + 1] : (args.find(a => String(a).startsWith('--model=')) || '').slice(8);
}

// The app loads some modules when first needed. One that is not loaded yet is looked for beside the others.
const loadedModule = (modules, is) => { for (const m of Object.values(modules)) { try { if (is(m.exports)) return m.exports; } catch (e) {} } return null; };
async function unloadedModule(modules, load, is, written) {
  const beside = Object.keys(modules).find(f => /[\\/]index\.chunk-[^\\/]*\.js$/.test(f));
  if (!beside) return null;
  const folder = path.dirname(beside);
  const files = (await fs.promises.readdir(folder)).filter(f => /^index\.chunk-.*\.js$/.test(f)).map(f => path.join(folder, f));
  // The first read of a file takes Windows about 16 ms, and there are hundreds: together they take a third of that.
  for (let i = 0; i < files.length; i += 32) {
    const some = files.slice(i, i + 32), texts = await Promise.all(some.map(f => fs.promises.readFile(f, 'utf8').catch(() => '')));
    for (const [at, text] of texts.entries()) if (written(text)) try { const made = load(some[at]); return is(made) ? made : null; } catch (e) {}
  }
  return null;
}

// The module the app asks for a chat's name.
async function titleModule(modules, load) {
  const names = m => typeof m.generateTitle === 'function' && typeof m.generateTitleAndBranch === 'function';
  return loadedModule(modules, names) || unloadedModule(modules, load, names, text => text.includes('exports.generateTitleAndBranch='));
}

// A message for one of ours can be the first of a chat, and the app gives that one to Claude to name the chat after: with the
// module above, or in the chat itself. `called` says which those are. Gives back null, with nothing changed, when it can't
// stop both.
function untitled(app, namer, called) {
  const inChat = app.sessionTitleSync, NAME = 'Private message';
  if (!namer || !inChat || typeof inChat.maybeTitleViaCli !== 'function') return null;
  const undo = ['generateTitle', 'generateTitleAndBranch'].map(name => wrap(namer, name, was => function (text, ...more) {
    return called(text) ? Promise.resolve(name === 'generateTitle' ? NAME : { title: NAME }) : was.call(this, text, ...more);
  }));
  undo.push(wrap(inChat, 'maybeTitleViaCli', was => async function (chat, ...more) {
    if (!chat || !called(chat.initialMessage)) return was.call(this, chat, ...more);
    chat.cliTitleWanted = undefined;
  }));
  return () => undo.reverse().forEach(f => f());
}

// Windows takes one line for a program and its arguments, and the environment as sorted lines of NAME=value.
const wordsOf = line => (String(line).match(/(?:[^\s"]|"(?:\\.|[^"\\])*")+/g) || []).map(w => w.replace(/"/g, ''));
const quoted = word => /^[^\s"]+$/.test(word) ? word : '"' + word.replace(/(\\*)("|$)/g, (_, slashes, end) => slashes + slashes + (end && '\\"')) + '"';
const objectOf = lines => Object.fromEntries(lines.map(l => { const at = l.indexOf('=', 1); return [l.slice(0, at), l.slice(at + 1)]; }));
const linesOf = env => Object.entries(env).filter(([, v]) => v !== undefined).map(([k, v]) => [k.toUpperCase(), `${k}=${v}`]).sort(([a], [b]) => a < b ? -1 : 1).map(([, l]) => l);

// Claude's app has three ways to start an engine, and picks one by the system and its own switches:
//   native.startProcess     its own code for Windows
//   postMessage of `ports`  a message to a thread or a process that starts it
//   childProcess.spawn      what is left
function engines({ childProcess, ports = [], native }, providerOf, envOf, guide) {
  const ours = (file, args, env) => {
    if (!/claude-code[\\/].*claude(\.exe)?$/i.test(String(file)) || !Array.isArray(args) || !args.includes('stream-json') || args.includes(guide)) return null;
    const model = modelOf(args), provider = providerOf(model);
    const clean = provider ? { ...Object.fromEntries(Object.entries(env).filter(([k]) => !HIDDEN.test(k))), ...OTHERS, ...envOf(provider, model) } : env;
    const extra = provider && recall(args);
    return { args: [...args, '--plugin-dir', guide, ...(extra ? ['--plugin-dir', extra.folder] : [])], env: { ...clean, ...extra?.env, VENCLAVE_ENGINE: file } };
  };
  const undo = [wrap(childProcess, 'spawn', was => function (file, args, options) {
    const it = ours(file, args, (options && options.env) || process.env);
    return it ? was.call(this, file, it.args, { ...options, env: it.env }) : was.apply(this, arguments);
  }), ...ports.map(port => wrap(port, 'postMessage', was => function (message, ...more) {
    const it = message && message.type === 'spawn' && ours(message.command, message.args, message.env || process.env);
    return was.call(this, it ? { ...message, args: it.args, env: it.env } : message, ...more);
  }))];
  if (native && typeof native.startProcess === 'function') undo.push(wrap(native, 'startProcess', was => function (start, ...more) {
    if (!start || !Array.isArray(start.environment)) return was.call(this, start, ...more);
    const args = wordsOf(start.commandLine).slice(1);
    const it = ours(start.program, args, objectOf(start.environment));
    return was.call(this, it ? { ...start, commandLine: `${start.commandLine} ${it.args.slice(args.length).map(quoted).join(' ')}`, environment: linesOf(it.env) } : start, ...more);
  }));
  return () => undo.forEach(f => f());
}

// For a second engine that a chat with Claude starts for one of its agents: the login it would inherit is blanked.
const agentEnv = env => ({ CLAUDE_CODE_OAUTH_TOKEN: '', ANTHROPIC_API_KEY: '', ...OTHERS, ...env });

module.exports = { manager, chats, mostUsed, engines, untitled, loadedModule, unloadedModule, titleModule, agentEnv };
