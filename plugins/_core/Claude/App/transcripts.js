const readers = ['readTranscriptForRenderer', 'getTranscript', 'getTranscriptTail', 'getTranscriptPage', 'getTranscriptToCopy'];
const required = [...readers, 'applyModelByRestart', 'warmSession', 'canRestartForModelNow', 'restartLosesWorkKind'];
const transcripts = require('./point')('transcript readers', 'Forget', [...required, 'hasPendingFor']);
function supported(app, ctx) {
  return transcripts.check(ctx, required.every(name => typeof app[name] === 'function') &&
    [app.permissionBroker, app.userDialogBroker].every(b => !b || typeof b.hasPendingFor === 'function'));
}
module.exports = { transcripts, readers, supported };
