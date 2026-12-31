// Files get to the phone and from it, also in a chat on a further Claude account. See engine/hooks/files.ts.
const fs = require('node:fs'), path = require('node:path');
const { definePlugin } = require('../../_api');
const { manager } = require('../Claude/App/chats');
const { bridge, attach } = require('../bridge');
const { uploader } = require('./upload');
const { inbox } = require('./fetch');
let leave;

module.exports = definePlugin({
  name: 'PhoneFiles',
  description: 'Files get to your phone and from it, also in a chat on another Claude account.',
  defaultEnabled: true,
  async start(ctx) {
    leave?.();
    const main = process.mainModule, modules = require('../Claude/App/modules')(ctx), folder = path.join(ctx.userDir, 'data', 'PhoneFiles');
    const { send, allowed } = uploader(modules, file => main.require(file)), offs = [];
    const box = inbox({ fetch: (url, init) => ctx.electron.net.fetch(url, init), allowed });
    let over = false, app = null;
    leave = () => { over = true; offs.reverse().forEach(f => f()); };
    const hear = e => box.hear(app, e), look = () => { if (app = manager(modules, ctx)) { clearInterval(timer); app.on('event', hear); } };
    const timer = setInterval(look, 2000);
    timer.unref();
    offs.push(() => { clearInterval(timer); app?.removeListener('event', hear); });
    look();
    const gateway = bridge(async (url, res) => {
      const session = url.searchParams.get('session'), signal = AbortSignal.timeout(25000);
      try {
        if (url.pathname === '/upload') res.end(await send(app, session, url.searchParams.get('path') ?? '', signal));
        else if (url.pathname === '/missing') res.end(JSON.stringify(await box.take(app, session, Math.min(20, Math.max(0, Number(url.searchParams.get('count')) || 0)), signal)));
        else res.writeHead(404).end();
      } catch (error) { ctx.log(`A file did not get ${url.pathname === '/upload' ? 'to' : 'from'} the phone: ` + (error.code ?? error.message)); res.writeHead(502).end(); }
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
