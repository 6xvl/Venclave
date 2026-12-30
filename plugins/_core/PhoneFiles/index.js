// Files that Claude sends reach the phone, also in a chat on a further Claude account. See engine/hooks/files.ts.
const fs = require('node:fs'), path = require('node:path');
const { definePlugin } = require('../../_api');
const { manager } = require('../chats');
const { bridge, attach } = require('../bridge');
const { uploader } = require('./upload');
let leave;

module.exports = definePlugin({
  name: 'PhoneFiles',
  description: 'Files that Claude sends reach your phone, also in a chat on another Claude account.',
  defaultEnabled: true,
  async start(ctx) {
    leave?.();
    const main = process.mainModule, modules = ctx.modules || main?.require('module')._cache || {}, folder = path.join(ctx.userDir, 'data', 'PhoneFiles');
    const upload = uploader(modules, file => main.require(file)), offs = [];
    let over = false;
    leave = () => { over = true; offs.reverse().forEach(f => f()); };
    const gateway = bridge(async (url, res) => {
      if (url.pathname !== '/upload') { res.writeHead(404).end(); return; }
      try { res.end(await upload(manager(modules), url.searchParams.get('session'), url.searchParams.get('path') ?? '', AbortSignal.timeout(25000))); }
      catch (error) { ctx.log('A file did not reach the phone: ' + (error.code ?? error.message)); res.writeHead(502).end(); }
    });
    offs.push(() => gateway.stop());
    await gateway.listen();
    if (over) return;
    fs.cpSync(path.join(ctx.pluginDir, 'engine'), folder, { recursive: true });
    gateway.publish(folder);
    offs.push(attach(ctx.electron, modules, folder));   // new chats, and those that are open
  },
  stop() { leave?.(); leave = null; },
});
