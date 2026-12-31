// `send` has the app upload a file for the account it is signed in to. The app's own function signs itself in, so no login comes by here.
// `allowed` asks the app whether it may fetch files of that organization, by its own rules.
const fs = require('node:fs'), path = require('node:path');
const { finder } = require('../Claude/App/upload');

const MOST = 100 * 1024 * 1024;
function uploader(modules, load, ctx) {
  const { make, allowed } = finder(modules, load, ctx);
  // Only for a chat on a further account: in the others Claude Code uploads by itself, and its no is a no.
  const send = async (app, session, file, signal) => {
    const chat = [...(app?.sessions?.values() ?? [])].find(c => c.cliSessionId === session);
    if (!/^claude-\d+:/.test(chat?.model ?? '')) throw Error('not a chat on a further account');
    const account = require('../Claude/App/account').account(app, ctx);
    if (!account?.accountUuid || !account.orgId) throw Error('the app is not signed in');
    if (!path.isAbsolute(file)) throw Error('no full path');
    const { size } = await fs.promises.stat(file).then(s => s.isFile() ? s : Promise.reject(Error('no file')));
    if (size > MOST) throw Error('too large');
    const maker = await make(), put = maker && await maker({ accountUuid: account.accountUuid, orgUuid: account.orgId });
    if (typeof put !== 'function') throw Error('the app did not take it: ' + (put?.refused ?? 'its upload was not found'));
    const done = await put({ name: path.basename(file), bytes: await fs.promises.readFile(file) }, signal);
    if (typeof done?.file_uuid !== 'string') throw Error('the app did not take it: ' + (done?.refused ?? 'no answer'));
    return done.file_uuid;
  };
  return { send, allowed };
}
module.exports = { uploader };
