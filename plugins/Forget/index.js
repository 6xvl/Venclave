const fs = require('node:fs');
const path = require('node:path');
const { definePlugin } = require('../_api');
const { bridge, attach } = require('../_core/bridge');
const { manager } = require('../_core/Claude/App/chats');
const { live } = require('./live');
const { cleanup } = require('./rows');

let active;
module.exports = definePlugin({
  name: 'Forget',
  description: 'List this local chat’s saved text and forget or restore it without changing the screen.',
  defaultEnabled: false,
  async start(ctx) {
    const modules = require('../_core/Claude/App/modules').required(ctx);
    const home = process.env.CLAUDE_CONFIG_DIR || path.join(require('node:os').homedir(), '.claude');
    const data = path.join(ctx.userDir, 'data', 'Forget');
    const folder = path.join(data, 'engine');
    if (fs.existsSync(data)) cleanup(path.join(home, 'projects'), data);
    const state = active = {};
    const notify = body => {
      ctx.log(body);
      const { Notification, dialog } = ctx.electron;
      try {
        if (Notification?.isSupported?.()) return new Notification({ title: 'Chat context', body }).show();
      } catch {}
      dialog?.showMessageBox?.({ title: 'Chat context', message: body }).catch(() => {});
    };
    const connect = () => {
      if (active !== state || state.live) return;
      const app = manager(modules, ctx);
      if (app) state.live = live(app, path.join(home, 'projects'), data, notify, undefined, undefined, ctx);
      else state.timer = setTimeout(connect, 1000);
    };
    const server = state.server = bridge(async (url, res) => {
      if (url.pathname !== '/run' || active !== state) { res.writeHead(503).end(); return; }
      const text = url.searchParams.get('input');
      let input;
      try { if (text && text.length <= 2048) input = JSON.parse(text); } catch {}
      const result = state.live?.run(url.searchParams.get('session'), input) ?? 'Session manager unavailable.';
      res.end(typeof result === 'string' ? result : JSON.stringify(result));
    });
    try {
      await server.listen();
      if (active !== state) return;
      fs.cpSync(path.join(ctx.pluginDir, 'engine'), folder, { recursive: true });
      connect();
      server.publish(folder);
      state.detach = attach(ctx.electron, modules, folder);
    } catch (error) {
      if (active === state) this.stop();
      throw error;
    }
  },
  stop() {
    const state = active;
    active = null;
    clearTimeout(state?.timer);
    state?.live?.stop();
    state?.detach?.();
    state?.server.stop();
  },
});
