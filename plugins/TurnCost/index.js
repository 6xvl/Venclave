'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { definePlugin } = require('../_api');
const { manager } = require('../_core/chats');
let leave;

module.exports = definePlugin({
  name: 'TurnCost',
  async start(ctx) {
    const doneOnly = await ctx.venclave.setting('when') === 'Only when done';
    const scripts = await Promise.all(['../_core/Claude/Page/chatof.js', 'page.js'].map(file => fs.readFile(path.join(ctx.pluginDir, file), 'utf8')));
    const boot = `(()=>{const doneOnly=${doneOnly};\n${scripts.join('\n')}\n})();0`;
    const { app, webContents } = ctx.electron;
    const pages = new Map(), waits = new Map();
    let worker, ticket = 0, chats, active = true;
    const fail = () => { for (const resolve of waits.values()) resolve(null); waits.clear(); };
    const read = (id, keys) => {
      if (!worker) {
        worker = new Worker(path.join(ctx.pluginDir, 'count.js'), { workerData: path.join(os.homedir(), '.claude', 'projects') });
        worker.on('message', ({ ticket, result }) => { waits.get(ticket)?.(result); waits.delete(ticket); });
        worker.on('error', fail);
        worker.on('exit', () => { worker = null; fail(); });
      }
      return new Promise(resolve => { waits.set(++ticket, resolve); worker.postMessage({ ticket, id, keys }); });
    };
    const run = (wc, code) => !wc.isDestroyed() && new URL(wc.getURL()).origin === 'https://claude.ai'
      ? wc.executeJavaScript(code) : Promise.reject(new Error('Not a Claude page'));
    function track(wc) {
      const page = { epoch: 0 };
      page.ready = async () => {
        const epoch = ++page.epoch;
        const current = () => active && pages.get(wc) === page && epoch === page.epoch;
        try {
          await run(wc, boot);
          while (current()) {
            const request = await run(wc, 'window.__VenclaveTurnCost?.next()');
            if (!Array.isArray(request) || !current()) break;
            chats ||= manager(ctx.modules || process.mainModule?.require('module')._cache || {});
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
        } catch {}
      };
      page.gone = () => pages.delete(wc);
      pages.set(wc, page);
      wc.on('dom-ready', page.ready);
      wc.once('destroyed', page.gone);
      page.ready();
    }
    const created = (_event, wc) => track(wc);
    app.on('web-contents-created', created);
    webContents.getAllWebContents().forEach(track);
    leave = () => {
      active = false;
      app.removeListener('web-contents-created', created);
      for (const [wc, page] of pages) {
        wc.removeListener('dom-ready', page.ready);
        wc.removeListener('destroyed', page.gone);
        Promise.resolve().then(() => run(wc, 'window.__VenclaveTurnCost?.leave();0')).catch(() => {});
      }
      pages.clear();
      worker?.terminate();
      fail();
    };
  },
  stop() { leave?.(); leave = null; },
});
