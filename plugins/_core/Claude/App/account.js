const signedIn = require('./point')('signed-in account', 'bots and phone files', ['managerOAuthAccount']);
function available(app, ctx) {
  return signedIn.check(ctx, typeof app?.managerOAuthAccount === 'function');
}
function account(app, ctx) {
  if (available(app, ctx)) return app.managerOAuthAccount();
}
module.exports = { signedIn, available, account };
