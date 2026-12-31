// `send` has the app upload a file for the account it is signed in to. The app's own function signs itself in, so no login comes by here.
// `allowed` asks the app whether it may fetch files of that organization, by its own rules.
const fs = require('node:fs'), path = require('node:path');
const { loadedModule, unloadedModule } = require('../Claude/App/app-modules');

const MOST = 100 * 1024 * 1024, ADDRESS = '/api/oauth/file_upload', LANE = 'desktop_linked_computer', RULE = 'chat_file_store_download', SCREEN = 'another organization on screen';
// Its name changes with each version of the app, its address doesn't.
const inIt = (exports, text) => Object.values(exports ?? {}).find(f => typeof f === 'function' && Function.prototype.toString.call(f).includes(text));
const makerIn = exports => inIt(exports, ADDRESS);

function uploader(modules, load) {
  let search;   // one at a time
  const is = exports => !!exports && typeof exports === 'object' && !!makerIn(exports);
  const find = async () => loadedModule(modules, is) ?? await (search ??= unloadedModule(modules, load, is, text => text.includes(ADDRESS) && text.includes(LANE)).finally(() => { search = null; }));
  const allowed = async org => {
    const found = await find(), rule = inIt(found, RULE), screen = inIt(found, SCREEN);
    return !!rule && !!screen && rule('download') === undefined && await screen(org) === undefined;
  };
  // Only for a chat on a further account: in the others Claude Code uploads by itself, and its no is a no.
  const send = async (app, session, file, signal) => {
    const chat = [...(app?.sessions?.values() ?? [])].find(c => c.cliSessionId === session);
    if (!/^claude-\d+:/.test(chat?.model ?? '')) throw Error('not a chat on a further account');
    const account = app.managerOAuthAccount?.();
    if (!account?.accountUuid || !account.orgId) throw Error('the app is not signed in');
    if (!path.isAbsolute(file)) throw Error('no full path');
    const { size } = await fs.promises.stat(file).then(s => s.isFile() ? s : Promise.reject(Error('no file')));
    if (size > MOST) throw Error('too large');
    const found = await find(), put = found && await makerIn(found)({ accountUuid: account.accountUuid, orgUuid: account.orgId });
    if (typeof put !== 'function') throw Error('the app did not take it: ' + (put?.refused ?? 'its upload was not found'));
    const done = await put({ name: path.basename(file), bytes: await fs.promises.readFile(file) }, signal);
    if (typeof done?.file_uuid !== 'string') throw Error('the app did not take it: ' + (done?.refused ?? 'no answer'));
    return done.file_uuid;
  };
  return { send, allowed };
}
module.exports = { uploader };
