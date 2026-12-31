const path = require('node:path');
const os = require('node:os');
const { definePlugin } = require('../_api');
const { manager } = require('../_core/Claude/App/chats');
const { attach } = require('./engine');
const { open } = require('./server');

let active;
module.exports = definePlugin({
  name: 'Undo',
  async start(ctx) {
    const state = active = {};
    const app = process.mainModule;
    const modules = require('../_core/Claude/App/modules').required(ctx);
    const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    const sessions = () => manager(modules, ctx)?.sessions || new Map();
    const bridge = await open(sessions, home, path.join(ctx.userDir, 'data', 'Undo'));
    if (active !== state) return bridge.close();
    state.bridge = bridge;
    try {
      const { port1, port2 } = new ctx.electron.MessageChannelMain();
      const ports = [app.require('worker_threads').Worker.prototype, Object.getPrototypeOf(port1)];
      port1.close(); port2.close();
      const native = Object.entries(modules).find(([file]) => /claude-native[^\\/]*\.node$/.test(file))?.[1].exports;
      state.detach = attach({ childProcess: app.require('child_process'), ports, native }, path.join(ctx.pluginDir, 'engine'), bridge.env);
    } catch (error) { bridge.close(); throw error; }
  },
  stop() {
    active?.detach?.();
    active?.bridge?.close();
    active = null;
  },
});
