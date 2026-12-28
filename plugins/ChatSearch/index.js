const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { definePlugin } = require('../_api');
const { manager } = require('../_core/chats');

let stop;
module.exports = definePlugin({
  name: 'ChatSearch',
  description: 'Find words in local chat messages from Search.',
  defaultEnabled: true,
  async start(ctx) {
    const script = await fs.readFile(path.join(ctx.pluginDir, 'page.js'), 'utf8');
    const { app, webContents } = ctx.electron;
    const pages = new Map(), waiting = new Map();
    let worker, idle, indexing, serial = 0, closed = false, chats, navigation;
    const modules = () => ctx.modules || process.mainModule?.require('module')._cache || {};
    function end() {
      clearTimeout(idle);
      clearTimeout(indexing);
      indexing = null;
      const old = worker;
      worker = null;
      if (old) old.terminate().catch(() => {});
      for (const finish of waiting.values()) finish([]);
    }
    function rest() {
      clearTimeout(idle);
      if (!indexing && !waiting.size) idle = setTimeout(end, 60_000);
    }
    function send(request) {
      if (!worker) {
        const current = worker = new Worker(path.join(ctx.pluginDir, 'worker.js'), { workerData: {
          file: path.join(ctx.userDir, 'data', 'ChatSearch.db'),
          root: path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects'),
        }, execArgv: [] });
        const failed = () => { if (current === worker) end(); };
        current.on('error', failed);
        current.on('exit', failed);
        current.on('message', msg => {
          if (current !== worker) return;
          if (msg.refreshed) { clearTimeout(indexing); indexing = null; }
          else waiting.get(msg.id)?.(msg.hits);
          rest();
        });
      }
      worker.postMessage(request);
    }
    function refresh() {
      if (indexing) return;
      try { send({}); indexing = setTimeout(end, 180_000); rest(); } catch { end(); }
    }
    function search(text, chats) {
      return new Promise(resolve => {
        const id = ++serial;
        const timer = setTimeout(end, 5000);
        waiting.set(id, hits => { clearTimeout(timer); waiting.delete(id); resolve(hits); });
        try { send({ id, text, chats }); rest(); } catch { end(); }
      });
    }
    // The files of the app's chats. A chat has a new one after some restarts, and keeps the names of the old.
    function filesOf() {
      chats ||= manager(modules());
      const files = new Map();
      for (const [id, chat] of chats?.sessions || []) for (const file of [chat.cliSessionId, ...(chat.priorCliSessionIds || [])]) if (file) files.set(file, { id, title: chat.title, isArchived: !!chat.isArchived });
      return files;
    }
    function rows(hits, files) {
      const found = new Map();
      for (const { chat, before, hit, after, at } of hits) {
        const of = files.get(chat);
        if (of && !found.has(of.id)) found.set(of.id, { ...of, before, hit, after, at });
      }
      return [...found.values()].slice(0, 8);
    }
    async function run(wc, code) {
      if (!wc.isDestroyed() && new URL(wc.getURL()).origin === 'https://claude.ai') return wc.executeJavaScript(code, true);
    }
    function track(wc) {
      let turn = 0;
      async function ready() {
        const now = ++turn;
        let latest;
        const alive = () => !closed && now === turn && pages.has(wc);
        try {
          if (!await run(wc, `${script}\ntrue`) || !alive()) return;
          while (alive()) {
            const request = await run(wc, 'window.__VenclaveChatSearch?.next()');
            if (!request || !alive()) break;
            if (typeof request.openChat === 'string') {
              if (/^[\w-]{1,128}$/.test(request.openChat) && chats?.sessions?.has(request.openChat)) {
                if (!navigation) for (const m of Object.values(modules())) {
                  try { if (typeof m.exports?.Navigation?.getDispatcher === 'function') { navigation = m.exports.Navigation; break; } } catch {}
                }
                try { navigation?.getDispatcher(wc)?.dispatchNavigate('/epitaxy/' + request.openChat); } catch {}
              }
              continue;
            }
            latest = request.id;
            if (request.open) refresh();
            if (typeof request.text !== 'string' || request.text.length > 512) continue;
            const current = () => alive() && latest === request.id;
            const files = filesOf();
            search(request.text, [...files.keys()]).then(async hits => {
              const result = rows(hits, files);
              if (current()) await run(wc, `window.__VenclaveChatSearch?.show(${JSON.stringify(request.id)},${JSON.stringify(result)});0`);
            }).catch(() => {});
          }
        } catch {}
      }
      const gone = () => pages.delete(wc);
      pages.set(wc, { ready, gone });
      wc.on('dom-ready', ready);
      wc.once('destroyed', gone);
      ready();
    }
    const made = (_event, wc) => track(wc);
    const warm = setTimeout(refresh, 5000);
    stop = () => {
      closed = true;
      clearTimeout(warm);
      end();
      app.removeListener('web-contents-created', made);
      for (const [wc, { ready, gone }] of pages) {
        wc.removeListener('dom-ready', ready);
        wc.removeListener('destroyed', gone);
        run(wc, 'window.__VenclaveChatSearch?.leave();0').catch(() => {});
      }
      pages.clear();
    };
    app.on('web-contents-created', made);
    webContents.getAllWebContents().forEach(track);
  },
  stop() { stop?.(); stop = null; },
});
