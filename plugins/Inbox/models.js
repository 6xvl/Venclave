const { configDir } = require('../_core/Claude/Files/claude-code');
const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');
const { manager } = require('../_core/Claude/App/chats');
const { currentModel, recent, stack } = require('../_core/chat-models');

async function models(ctx) {
  const logos = {};
  for (const key of ['codex', 'deepseek', 'qwen', 'ollama']) {
    try {
      const svg = await fs.promises.readFile(path.join(ctx.pluginDir, '../Providers/logos', key + '.svg'), 'utf8');
      logos[key] = 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
    } catch {}
  }
  const worker = new Worker(path.join(ctx.pluginDir, 'history.js'), { workerData: path.join(configDir(), 'projects') });
  let done, alive = true, timer;
  worker.on('message', result => done?.(result));
  worker.on('error', () => { alive = false; done?.(null); });
  worker.on('exit', () => { alive = false; done?.(null); });
  const key = 'modelHistory';
  const cache = new Map(Object.entries(await ctx.venclave.get(key) || {})), checked = new Map();
  let dirty = false;
  const queue = new Map();
  const observed = new Map();
  let writing = false, app;
  async function work() {
    if (writing || !alive) return;
    writing = true;
    const count = queue.size;
    for (let i = 0; alive && queue.size && i < count; i++) {
      const [id, [cli, current]] = queue.entries().next().value;
      queue.delete(id);
      try {
        const old = cache.get(id) || {};
        if (!alive) break;
        const seen = (current || []).reduceRight(recent, old.seen || []);
        let past = old.cli === cli ? old.past : { offset: 0, models: old.past?.models || [] };
        if (cli && Date.now() - (checked.get(cli) || 0) > 30000) {
          checked.set(cli, Date.now());
          past = await new Promise(resolve => { done = resolve; worker.postMessage({ id: cli, saved: past }); }) || past;
          done = null;
        }
        if (!alive) break;
        const next = { cli, seen, past };
        if (JSON.stringify(next) !== JSON.stringify(old)) { cache.set(id, next); dirty = true; }
      } catch {}
    }
    if (alive && app?.sessions?.size && [...app.sessions.values()].some(chat => currentModel(app, chat?.model))) {
      for (const id of cache.keys()) if (!app.sessions.has(id)) { cache.delete(id); observed.delete(id); dirty = true; }
    }
    if (alive && dirty) {
      try { await ctx.venclave.set(key, Object.fromEntries(cache)); dirty = false; } catch {}
    }
    writing = false;
  }
  return {
    logos,
    async read(ids) {
      app ||= manager(require('../_core/Claude/App/modules')(ctx), ctx);
      const out = Object.create(null);
      for (const id of ids) {
        if (typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) continue;
        const chat = app?.sessions?.get?.(id), current = currentModel(app, chat?.model), old = cache.get(id);
        if (!chat) continue;
        let seen = observed.get(id) || old?.seen || [];
        if (current && (seen[0]?.model !== current.model || seen[0]?.key !== current.key)) {
          seen = recent(seen, { ...current, at: seen.length ? Date.now() : Number(chat.lastActivityAt) || 0 });
          observed.set(id, seen);
        }
        if (current) out[id] = stack(seen, [...(old?.past?.models || []), ...(old?.seen || [])], current);
        queue.set(id, [chat.cliSessionId, seen]);
      }
      if (!timer) timer = setImmediate(() => { timer = null; work(); });
      return out;
    },
    leave() { alive = false; clearImmediate(timer); worker.terminate(); },
  };
}
module.exports = { models };
