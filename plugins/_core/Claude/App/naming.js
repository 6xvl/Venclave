const { loadedModule, unloadedModule } = require('./app-modules');
// The module the app asks for a chat's name.
async function titleModule(modules, load = require('./modules').load, ctx) {
  const names = m => typeof m.generateTitle === 'function' && typeof m.generateTitleAndBranch === 'function';
  return naming.check(ctx, loadedModule(modules, names) || await unloadedModule(modules, load, names, text => text.includes(naming.texts[0])));
}

function inChat(app, ctx) {
  return naming.check(ctx, typeof app.sessionTitleSync?.maybeTitleViaCli === 'function' && app.sessionTitleSync);
}
const naming = require('./point')('chat naming', 'private chat titles', ['exports.generateTitleAndBranch=', 'generateTitle', 'maybeTitleViaCli']);
module.exports = { titleModule, inChat, naming };
