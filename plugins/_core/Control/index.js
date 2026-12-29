const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { definePlugin } = require('../../_api');
const { bridge, attach } = require('../bridge');
const { running } = require('../plugin-actions');
const commands = require('./commands');

let active;
module.exports = definePlugin({
  name: 'Control',
  description: 'Control Venclave plugins and themes from chat.',
  async start(ctx) {
    const host = globalThis.__claudePlugins;
    const folder = path.join(ctx.userDir, 'data', 'Control');
    const state = active = {};
    const run = commands(host, text => new Promise(resolve => {
      let notices, timer;
      const deadline = Date.now() + 60000;
      const slot = `control-${randomUUID()}`;
      const done = answer => {
        clearTimeout(timer);
        state.cancel = null;
        try { notices?.dismiss(slot); } catch {}
        resolve(answer === 'Allow' && Date.now() >= deadline ? 'confirmation timed out' : answer);
      };
      state.cancel = () => done('Control reloaded');
      timer = setTimeout(() => done('confirmation timed out'), 60000);
      try {
        notices = running(host, 'Notices');
        if (notices.ask(text, slot, done)) return;
      } catch {}
      done('no Claude window available for confirmation');
    }), () => active === state, ctx.userDir);
    const server = state.server = bridge(async (url, res) => {
      if (url.pathname !== '/run' || active !== state) { res.writeHead(503).end(); return; }
      const text = url.searchParams.get('input');
      let input;
      try { if (text && text.length <= 2048) input = JSON.parse(text); } catch {}
      const result = await run(input);
      res.end(typeof result === 'string' ? result : JSON.stringify(result));
    });
    try {
      await server.listen();
      if (active !== state) return;
      fs.cpSync(path.join(ctx.pluginDir, 'engine'), folder, { recursive: true });
      server.publish(folder);
      state.detach = attach(ctx.electron, ctx.modules || process.mainModule.require('module')._cache, folder);
    } catch (error) {
      if (active === state) this.stop();
      throw error;
    }
  },
  stop() {
    const state = active;
    active = null;
    state?.cancel?.();
    state?.detach?.();
    state?.server.stop();
  },
});
