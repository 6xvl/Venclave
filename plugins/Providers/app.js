// What Providers needs from Claude's app besides `chats` and `engines`, which are in _core/engines.js.
const fs = require('fs'), path = require('path');
const { manager } = require('../_core/chats');
const { OTHERS, wrap } = require('../_core/engines');

// The models of the chats from the last 30 days, the one with the most turns first.
function mostUsed(app) {
  const since = Date.now() - 30 * 24 * 60 * 60 * 1000, turns = new Map();
  for (const { model, completedTurns, lastActivityAt } of app.sessions.values()) {
    if (model && lastActivityAt > since) turns.set(model, (turns.get(model) || 0) + (completedTurns || 1));
  }
  return [...turns].sort((a, b) => b[1] - a[1]).map(([model]) => model);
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
// `held` says the same of a chat by its model.
function untitled(app, namer, called, held = () => false) {
  const inChat = app.sessionTitleSync, NAME = 'Private message';
  if (!namer || !inChat || typeof inChat.maybeTitleViaCli !== 'function') return null;
  const heldText = text => !!app.sessions && [...app.sessions.values()].some(c => held(c.model) && c.initialMessage === text);
  const undo = ['generateTitle', 'generateTitleAndBranch'].map(name => wrap(namer, name, was => function (text, ...more) {
    return called(text) || heldText(text) ? Promise.resolve(name === 'generateTitle' ? NAME : { title: NAME }) : was.call(this, text, ...more);
  }));
  undo.push(wrap(inChat, 'maybeTitleViaCli', was => async function (chat, ...more) {
    if (!chat || !called(chat.initialMessage) && !held(chat.model)) return was.call(this, chat, ...more);
    chat.cliTitleWanted = undefined;
  }));
  return () => undo.reverse().forEach(f => f());
}

// For a second engine that a chat with Claude starts for one of its agents: the login it would inherit is blanked.
const agentEnv = env => ({ CLAUDE_CODE_OAUTH_TOKEN: '', ANTHROPIC_API_KEY: '', ...OTHERS, ...env });

module.exports = { manager, mostUsed, untitled, loadedModule, unloadedModule, titleModule, agentEnv };
