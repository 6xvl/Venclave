'use strict';
const { configDir } = require('../_core/Claude/Files/claude-code');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { windows, run: execute } = require('../_core/Claude/App/pages');
const { listen, owned } = require('../_core/Claude/report');
const { definePlugin } = require('../_api');
const { manager } = require('../_core/Claude/App/chats');
let leave;

module.exports = definePlugin({
  name: 'TurnCost',
  async start(ctx) {
    const doneOnly = await ctx.venclave.setting('when') === 'Only when done';
    const scripts = await Promise.all(['../_core/Claude/find.js', '../_core/Claude/Page/chatof.js', '../_core/Claude/Page/answers.js', 'page.js'].map(file => fs.readFile(path.join(ctx.pluginDir, file), 'utf8')));
    const boot = `(()=>{const doneOnly=${doneOnly};\n${scripts.join('\n')}\n})();0`;
    const waits = new Map();
    let worker, ticket = 0, chats;
    const fail = () => { for (const resolve of waits.values()) resolve(null); waits.clear(); };
    const read = (id, keys) => {
      if (!worker) {
        worker = new Worker(path.join(ctx.pluginDir, 'count.js'), { workerData: path.join(configDir(), 'projects') });
        worker.on('message', ({ ticket, result }) => { waits.get(ticket)?.(result); waits.delete(ticket); });
        worker.on('error', fail);
        worker.on('exit', () => { worker = null; fail(); });
      }
      return new Promise(resolve => { waits.set(++ticket, resolve); worker.postMessage({ ticket, id, keys }); });
    };
    const run = (wc, code) => execute(wc, code, false);
    const { stop } = windows(ctx, async (wc, signal) => {
      const current = () => !signal.aborted;
      await run(wc, owned(ctx, boot));
      if (current()) listen(ctx, code => current() ? run(wc, code) : undefined);
      while (current()) {
        const request = await run(wc, 'window.__VenclaveTurnCost?.next()');
        if (!Array.isArray(request) || !current()) break;
        chats ||= manager(require('../_core/Claude/App/modules')(ctx), ctx);
        const rows = [];
        for (const [id, keys] of request) {
          if (!current()) break;
          const cli = chats?.sessions?.get(id)?.cliSessionId;
          if (cli && Array.isArray(keys)) rows.push([id, await read(cli, keys)]);
        }
        const payload = JSON.stringify(rows);
        if (current()) {
          await run(wc, `window.__VenclaveTurnCost?.load(${payload});0`);
        }
      }
    }, wc => Promise.resolve().then(() => run(wc, 'window.__VenclaveTurnCost?.leave();0')));
    leave = () => {
      stop();
      worker?.terminate();
      fail();
    };
  },
  stop() { leave?.(); leave = null; },
});
