const { loadedModule, unloadedModule } = require('./app-modules');
const ADDRESS = '/api/oauth/file_upload', LANE = 'desktop_linked_computer', RULE = 'chat_file_store_download', SCREEN = 'another organization on screen';
// Its name changes with each version of the app, its address doesn't.
const inIt = (exports, text) => Object.values(exports ?? {}).find(f => typeof f === 'function' && Function.prototype.toString.call(f).includes(text));
const makerIn = exports => inIt(exports, ADDRESS);

function finder(modules, load = require('./modules').load, ctx) {
  let search;   // one at a time
  const is = exports => !!exports && typeof exports === 'object' && !!makerIn(exports);
  const find = async () => upload.check(ctx, loadedModule(modules, is) ?? await (search ??= unloadedModule(modules, load, is, text => text.includes(ADDRESS) && text.includes(LANE)).finally(() => { search = null; })));
  const allowed = async org => {
    const found = await find(), rule = inIt(found, RULE), screen = inIt(found, SCREEN);
    return checks.check(ctx, !!rule && !!screen) && rule('download') === undefined && await screen(org) === undefined;
  };
  return { allowed, make: async () => makerIn(await find()) };
}
const checks = require('./point')('download rules', 'receiving phone files', [RULE, SCREEN]);
const upload = require('./point')('file upload', 'sending phone files', [ADDRESS, LANE]);
module.exports = { finder, checks, upload };
