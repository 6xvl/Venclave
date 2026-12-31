// What Providers needs from Claude's app besides `chats` and `engines`, which are in _core/Claude/App/engines.js.
const { manager } = require('../_core/Claude/App/chats');
const { OTHERS, wrap } = require('../_core/Claude/App/engines');
const { titleModule, inChat } = require('../_core/Claude/App/naming');

// The models of the chats from the last 30 days, the one with the most turns first.
function mostUsed(app) {
  const since = Date.now() - 30 * 24 * 60 * 60 * 1000, turns = new Map();
  for (const { model, completedTurns, lastActivityAt } of app.sessions.values()) {
    if (model && lastActivityAt > since) turns.set(model, (turns.get(model) || 0) + (completedTurns || 1));
  }
  return [...turns].sort((a, b) => b[1] - a[1]).map(([model]) => model);
}

// A message for one of ours can be the first of a chat, and the app gives that one to Claude to name the chat after: with the
// module above, or in the chat itself. `called` says which those are. Gives back null, with nothing changed, when it can't
// stop both.
// `held` says the same of a chat by its model.
function untitled(app, namer, called, held = () => false, ctx) {
  const titles = inChat(app, ctx), NAME = 'Private message';
  if (!namer || !titles) return null;
  const heldText = text => !!app.sessions && [...app.sessions.values()].some(c => held(c.model) && c.initialMessage === text);
  const undo = ['generateTitle', 'generateTitleAndBranch'].map(name => wrap(namer, name, was => function (text, ...more) {
    return called(text) || heldText(text) ? Promise.resolve(name === 'generateTitle' ? NAME : { title: NAME }) : was.call(this, text, ...more);
  }));
  undo.push(wrap(titles, 'maybeTitleViaCli', was => async function (chat, ...more) {
    if (!chat || !called(chat.initialMessage) && !held(chat.model)) return was.call(this, chat, ...more);
    chat.cliTitleWanted = undefined;
  }));
  return () => undo.reverse().forEach(f => f());
}

// For a second engine that a chat with Claude starts for one of its agents: the login it would inherit is blanked.
const agentEnv = env => ({ CLAUDE_CODE_OAUTH_TOKEN: '', ANTHROPIC_API_KEY: '', ...OTHERS, ...env });

module.exports = { manager, mostUsed, untitled, titleModule, agentEnv };
