const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { randomBytes } = require('node:crypto');
const { definePlugin } = require('../_api');
const { choose, sizes, jobs, defaults } = require('./choose');
const { wallet, reader, claude, unloadedPlan, codex, codexLimits, loaded, gpu, gpuReady } = require('./limits');

const { attach, inventory } = require('./engine');

function walletKey(home) {
  const { keyIn, settings } = require('../Providers');
  const { key } = require('../Providers/providers/deepseek');
  let file;
  try { file = JSON.parse(fs.readFileSync(path.join(home, 'Providers.settings.json'), 'utf8'))?.keys; } catch {}
  return keyIn(typeof file === 'string' ? file : settings.keys.default, key);
}

function providersEnabled(userDir) {
  try { return JSON.parse(fs.readFileSync(path.join(userDir, 'plugins.json'), 'utf8').replace(/^\uFEFF/, ''))?.Providers === true; }
  catch { return false; }
}

function sources(modules, providers, home, load) {
  const has = id => providers().find(p => p.id === id);
  let search;   // one search, also when it takes longer than an answer may
  return {
    claude: async () => {
      const windows = await claude(modules, () => search ??= unloadedPlan(modules, load).finally(() => { search = null; }));
      return { windows, ready: windows.some(w => w.label === '5-hour limit' || w.label === 'Weekly · all models'), why: windows.length ? 'desktop plan' : 'unknown' };
    },
    codex: async signal => {
      if (!has('codex')) return { why: 'not connected' };
      const { windows, modelUsed } = codexLimits(await codex(signal));
      return { windows, modelUsed, ready: windows.length > 0, why: windows.length ? 'subscription' : 'unknown' };
    },
    local: async signal => {
      const model = has('local');
      if (!/qwen/i.test(model?.name ?? '') || !await loaded(model, signal)) return { why: 'no running Qwen reported by Providers' };
      return { ...gpuReady(await gpu(signal)), model: model.model };
    },
    deepseek: signal => wallet(signal, { connected: !!has('deepseek')?.model, key: () => walletKey(home) }),
  };
}

async function advise(size, job, read, shares, inventory = () => []) {
  if (!sizes.includes(size) || !jobs.includes(job)) return 'Use size toggle, small, medium or large and job read, code, review or plan.';
  const fresh = job !== 'plan' && shares?.deepseek > 0 && inventory().some(p => p.id === 'deepseek' && p.model);
  const limits = await read(fresh);
  const connected = inventory();
  const options = limits.map(l => {
    if (!['codex', 'local', 'deepseek'].includes(l.id)) return l;
    const provider = connected.find(p => p.id === l.id);
    return { ...l, ready: l.ready && !!provider?.model && (l.id !== 'local' || l.model === provider.model), model: provider?.model, models: provider?.models, why: l.id === 'deepseek' && !provider?.model ? 'not connected; paid' : l.why };
  });
  const { best, next, delegateSize, why } = choose({ size, job, limits: options, shares, fresh });
  const show = route => route ? `${route.agent} (${route.model})` : 'none';
  return [...options.map(l => `${l.name}: ${l.windows.length ? l.windows.map(w => `${w.label} ${w.used}%${w.resets ? ` (resets ${w.resets})` : ''}`).join(', ') : l.why}${l.staleAt == null ? '' : `, ${Math.floor((Date.now() - l.staleAt) / 60000) || '<1'} min old`}`),
    `Best: ${show(best)}; next: ${show(next)}; work item: ${delegateSize}. ${why}`].join('\n');
}

let active;
module.exports = Object.assign(definePlugin({
  name: 'SmartRouter',
  async start(ctx) {
    const state = active = {};
    const shares = Object.fromEntries(await Promise.all(Object.keys(defaults).map(async key => {
      const value = await ctx.venclave.setting(key);
      return [key, Number.isFinite(value) && value >= 0 && value <= 100 ? value : defaults[key]];
    })));
    if (active !== state) return;
    const home = path.join(ctx.userDir, 'data');
    const folder = path.join(home, 'SmartRouter');
    const file = path.join(folder, 'bridge.json');
    const providers = () => inventory(home).filter(p => p.id !== 'deepseek' || providersEnabled(ctx.userDir));
    const app = process.mainModule;
    const modules = ctx.modules || app?.require('module')._cache || {};
    const read = reader(sources(modules, providers, home, file => app.require(file)));
    const token = randomBytes(32).toString('hex');
    const server = state.server = http.createServer(async (req, res) => {
      if (req.method !== 'POST' || req.headers.authorization !== `Bearer ${token}`) { res.writeHead(404).end(); return; }
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname === '/ready') { res.writeHead(204).end(); return; }
        if (url.pathname !== '/route') { res.writeHead(404).end(); return; }
        res.end(await advise(url.searchParams.get('size'), url.searchParams.get('job'), read, shares, providers));
      } catch { res.writeHead(503).end(); }
    });
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    if (active !== state) { server.close(); return; }
    try {
      fs.cpSync(path.join(ctx.pluginDir, 'engine'), folder, { recursive: true });
      fs.writeFileSync(file + '.new', JSON.stringify({ port: server.address().port, token }), { mode: 0o600 });
      fs.renameSync(file + '.new', file);
      state.file = file;
      state.detach = attach(ctx.electron, modules, folder);
    } catch (error) { if (active === state) this.stop(); throw error; }
  },
  stop() {
    const state = active;
    active = null;
    state?.detach?.();
    if (state?.file) fs.rmSync(state.file, { force: true });
    state?.server?.close();
    state?.server?.closeAllConnections();
  },
}), { advise, sources });
