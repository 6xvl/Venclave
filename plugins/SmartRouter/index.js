const { settings } = require('./plugin.json');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { bridge, attach } = require('../_core/bridge');
const { definePlugin } = require('../_api');
const { legacyModel } = require('./legacy');
const { weigh } = require('./weights');
const { selectModel } = require('./models');
const { choose, sizes, jobs, defaults, pressure } = require('./choose');
const { wallet, reader, claude, further, planReader, codex, codexLimits, loaded, gpu, gpuReady } = require('./limits');

const { kinds, history, record, read: readSettings } = require('./learning');
const { manager } = require('../_core/Claude/App/chats');
const { inventory, nativeCatalog } = require('./engine');
const { measure } = require('./size');

function walletKey(home, id = 'deepseek') {
  const { keyIn, settings } = require('../Providers');
  const { key, url } = require('../Providers/providers/deepseek');
  if (new URL(url).origin !== 'https://api.deepseek.com') return '';
  const { keys, binding } = require('../Providers/keys');
  if (id !== 'deepseek') return keys(path.join(home, 'ProviderKeys')).get(id, binding('deepseek', require('../Providers').services.deepseek.api));
  const typed = keys(path.join(home, 'ProviderKeys')).get('deepseek', binding('deepseek', url));   // in the Providers tab
  if (typed) return typed;
  let file;
  try { file = JSON.parse(fs.readFileSync(path.join(home, 'Providers.settings.json'), 'utf8'))?.keys; } catch {}
  return keyIn(typeof file === 'string' ? file : settings.keys.default, key);
}

function providersEnabled(userDir) {
  try { return JSON.parse(fs.readFileSync(path.join(userDir, 'plugins.json'), 'utf8').replace(/^\uFEFF/, ''))?.Providers === true; }
  catch { return false; }
}

// Gives a function that lists the AIs that are set up now, Claude's further accounts too.
function connected(userDir) {
  const home = path.join(userDir, 'data'), list = require('../Providers').recordsIn(path.join(home, 'ProviderList'), () => false);
  return () => {
    const enabled = providersEnabled(userDir);
    const current = inventory(home).filter(p => (p.id !== 'deepseek' && !p.own) || enabled);
    if (enabled) for (const id of list.ids().filter(id => /^claude-\d+$/.test(id))) {
      const r = list.read(id);
      if (r?.provider === 'claude' && r.enabled !== false) current.push({ id, name: r.name, provider: 'claude' });
    }
    return current;
  };
}

async function subscription(signal, folder) {
  const limits = codexLimits(await codex(signal, folder));
  return { ...limits, ready: limits.windows.length > 0, why: limits.windows.length ? 'subscription' : 'unknown' };
}

function sources(findPlan, providers, home) {
  const has = id => providers().find(p => p.id === id);
  const extra = {};
  for (const p of providers()) {
    if (p.provider === 'codex' && p.folder) extra[p.id] = { name: p.name, kind: 'subscription', read: signal => subscription(signal, p.folder) };
    if (p.provider === 'deepseek' && p.share > 0) extra[p.id] = { name: p.name, kind: 'money', read: signal => wallet(signal, { connected: !!p.model, key: () => walletKey(home, p.id) }) };
  }
  return {
    ...extra,
    claude: async () => {
      const windows = await claude(findPlan);
      return { windows, ready: windows.some(w => w.label === '5-hour limit' || w.label === 'Weekly · all models'), why: windows.length ? 'desktop plan' : 'unknown' };
    },
    codex: async signal => {
      if (!has('codex')) return { why: 'not connected' };
      return subscription(signal);
    },
    local: async signal => {
      const model = has('local');
      if (!/qwen/i.test(model?.name ?? '') || !await loaded(model, signal)) return { why: 'no running Qwen reported by Providers' };
      return { ...gpuReady(await gpu(signal)), model: model.model };
    },
    deepseek: signal => wallet(signal, { connected: !!has('deepseek')?.model, key: () => walletKey(home) }),
  };
}

function withAccounts(input) {
  const { limits, kind, size, job, shares, failed } = input;
  const extra = l => l.provider === 'codex';
  if (!limits.some(extra)) return choose(input);
  const tier = failed || size === 'large' || job === 'review' || kind === 'review' ? 'strong' : 'middle';
  const rows = limits.filter(l => extra(l) || l.id === 'codex').map(l => {
    const strip = m => m?.replace(`${l.id}:`, '');
    const source = { ...l, id: 'codex', own: false, model: strip(l.model), models: l.models?.map(strip) };
    const model = kind ? selectModel(source, tier) : legacyModel(size, job, failed);
    const { raw, time: { reset, pace } } = pressure(source, model, Date.now());
    const tight = [...l.windows, ...(l.modelWindows?.[model] || [])].find(w => w.used === raw);
    return { l, source, raw, tight, score: weigh({ room: 1 - raw / 100, reset, pace }, shares).score, eligible: l.ready && l.windows.length && raw < 100 && source.models?.includes(model) };
  });
  const first = rows.find(r => !extra(r.l));
  const usable = rows.filter(r => r.eligible && r.l.staleAt == null);
  const lowest = Math.min(...usable.map(r => r.raw));
  const roomy = usable.filter(r => lowest >= 90 || r.raw < 90).sort((a, b) => b.score - a.score)[0];
  const pick = shares?.accounts && roomy || first;
  const result = choose({ ...input, limits: limits.filter(l => !extra(l) && l.id !== 'codex').concat(pick ? [pick.source] : []) });
  for (const route of [result.best, result.next]) {
    if (route?.agent === 'providers:codex' && pick && extra(pick.l)) {
      route.agent = `providers:${pick.l.id}`;
      route.model = `${pick.l.id}:${route.model}`;
    }
  }
  if (roomy && roomy !== first) {
    const reason = first?.tight ? `${first.l.name} is at ${first.raw}% ${first.tight.label}. ` : '';
    result.why += ` ${reason}${roomy.l.name} (providers:${roomy.l.id}) has ${100 - roomy.raw}% left.`;
  }
  return result;
}

async function advise(size, job, read, shares, inventory = () => [], kind, preferences, results, native, chatModel, issue, grown) {
  if (!sizes.includes(size) || !jobs.includes(job)) return 'Use size toggle, small, medium or large and job read, code, review or plan.';
  if (kind != null && !kinds.includes(kind)) return 'Use kind ui, code, debug, review, research, writing or plan.';
  const fresh = (kind || job !== 'plan') && inventory().some(p => p.model && (p.id === 'deepseek' ? shares?.deepseek > 0 : p.own && p.paid && p.share > 0));
  const asked = size, [limits, catalog, sized] = await Promise.all([read(fresh), native, grown]);
  size = sized?.size ?? size;
  const connected = catalog ? [...inventory().filter(p => p.id !== 'claude'), catalog] : inventory();
  const options = limits.map(l => {
    if (kind && l.id === 'claude') {
      const provider = connected.find(p => p.id === l.id);
      return provider ? { ...l, model: provider.model, models: provider.models } : l;
    }
    const provider = connected.find(p => p.id === l.id);
    if (provider?.provider) return { ...l, ...provider, ready: l.ready && !!provider.model };
    if (!['codex', 'local', 'deepseek'].includes(l.id)) return l;
    return { ...l, ready: l.ready && !!provider?.model && (l.id !== 'local' || l.model === provider.model), model: provider?.model, models: provider?.models, why: l.id === 'deepseek' && !provider?.model ? 'not connected; paid' : l.why };
  });
  for (const { id, name, model, models, own, paid, share } of connected) {
    if (own && share > 0 && !options.some(l => l.id === id)) options.push({ id, name, own, paid, share, model, models, kind: paid ? 'money' : 'free', windows: [], ready: !!model, why: paid ? 'paid; you added it, usage unknown' : 'your own server' });
  }
  const input = { size, job, failed: sized?.failed, limits: options, shares, fresh, kind, preferences, history: results, chatModel };
  const { best, next, delegateSize, why } = withAccounts(input);
  const unknown = connected.filter(p => p.provider === 'claude').map(p => ` ${p.name} (${p.id}): limits unknown; not selected.`).join('');
  const show = route => route ? `${route.agent} (${route.model})` : 'none';
  if (kind) {
    const name = best?.agent === 'providers:codex' ? 'Codex' : best?.agent === 'general-purpose' ? 'Claude' : best?.agent === 'this chat' ? 'This chat' : options.find(l => `providers:${l.id}` === best?.agent)?.name ?? best?.agent;
    const ai = best?.agent === 'providers:codex' ? 'codex' : ['this chat', 'general-purpose'].includes(best?.agent) ? 'claude' : null;
    const id = ai && issue?.({ ai, kind, size, asked });
    return `${sized?.note ?? ''}${best ? `${name} (${best.model}): ` : ''}${why}${unknown}${id ? ` [${id}]` : ''}`;
  }
  return [...(sized?.note ? [sized.note.trim()] : []), ...options.map(l => `${l.name}: ${l.windows.length ? l.windows.map(w => `${w.label} ${w.used}%${w.resets ? ` (resets ${w.resets})` : ''}`).join(', ') : l.why}${l.staleAt == null ? '' : `, ${Math.floor((Date.now() - l.staleAt) / 60000) || '<1'} min old`}`),
    `Best: ${show(best)}; next: ${show(next)}; work item: ${delegateSize}. ${why}${unknown}`].join('\n');
}

const day = 86400000;
function receipts(now = Date.now) {
  const pending = new Map();
  const forget = id => { clearTimeout(pending.get(id)?.timer); pending.delete(id); };
  return {
    issue(route) {
      let id;
      do { id = randomBytes(8).toString('base64url'); } while (pending.has(id));
      const timer = setTimeout(() => forget(id), day).unref();
      pending.set(id, { ...route, expires: now() + day, timer });
      return id;
    },
    accept(input, save) {
      const route = pending.get(input.id);
      if (!route) return false;
      if (route.expires <= now()) { forget(input.id); return false; }
      if (route.ai !== input.ai || route.kind !== input.kind || ![route.size, route.asked].includes(input.size) || !save({ ...input, size: route.size })) return false;
      forget(input.id);
      return true;
    },
    clear() { for (const id of pending.keys()) forget(id); },
  };
}

function currentChatModel(app, id) {
  if (!id) return;
  const model = (app?.sessions?.get(id) ?? [...(app?.sessions?.values() ?? [])].find(chat => chat.cliSessionId === id))?.model;
  return typeof model === 'string' && /(?:^|[- .])(?:claude|opus|sonnet|haiku|fable)(?:$|[- .])/i.test(model) ? model : undefined;
}

// For a chat on a further Claude account that account is "Claude": gives { read, providers } as it has to see them.
function forChat(model, read, providers, home) {
  const id = /^(claude-\d+):/.exec(model ?? '')?.[1], own = id && providers().find(p => p.id === id);
  if (!own) return { read, providers };
  let seen = {};
  try { seen = JSON.parse(fs.readFileSync(path.join(home, 'Limits.json'), 'utf8')); } catch {}
  return { read: async fresh => (await read(fresh)).map(l => l.id === 'claude' ? further(seen, own) : l), providers: () => providers().filter(p => p.id !== id) };
}

let active;
module.exports = Object.assign(definePlugin({
  name: 'SmartRouter',
  async start(ctx) {
    const state = active = {};
    const shares = Object.fromEntries(await Promise.all(Object.keys(defaults).map(async key => {
      const value = await ctx.venclave.setting(key);
      return [key, Number.isFinite(value) && value >= 0 && value <= settings[key].max ? value : defaults[key]];
    })));
    shares.accounts = await ctx.venclave.setting('accounts') === true;
    if (active !== state) return;
    const home = path.join(ctx.userDir, 'data');
    const folder = path.join(home, 'SmartRouter');
    const tickets = state.tickets = receipts();
    const feedback = path.join(folder, 'outcomes.json');
    const preferences = path.join(home, 'SmartRouter.settings.json');
    const providers = connected(ctx.userDir);
    const modules = require('../_core/Claude/App/modules')(ctx);
    const findPlan = planReader(modules, undefined, ctx);
    const read = reader(() => sources(findPlan, providers, home));
    const gateway = state.gateway = bridge(async (url, res) => {
      if (url.pathname === '/ready') { res.writeHead(204).end(); findPlan().catch(() => {}); return; }   // a chat opens: found before its first question
      if (url.pathname === '/how_it_went') {
        const input = Object.fromEntries(url.searchParams);
        let saved;
        for (let attempt = 0; ; attempt++) {
          try { saved = tickets.accept(input, value => record(feedback, value)); break; }
          catch (error) {
            if (error.code !== 'EEXIST' || attempt >= 10) throw error;
            await new Promise(resolve => setTimeout(resolve, 25));
          }
        }
        res.end(saved ? 'Outcome recorded.' : 'Use an unused routing ID with its matching AI, kind, size and a valid outcome.');
        return;
      }
      if (url.pathname !== '/route') { res.writeHead(404).end(); return; }
      const kind = url.searchParams.get('kind'), size = url.searchParams.get('size'), job = url.searchParams.get('job');
      const grown = measure({ size, job, folder: url.searchParams.get('folder'), names: url.searchParams.getAll('names'), failed: url.searchParams.get('failed') === 'true' });
      const chatModel = currentChatModel(manager(modules, ctx), url.searchParams.get('session')), its = forChat(chatModel, read, providers, home);
      res.end(await advise(size, job, its.read, shares, its.providers, kind, kind && readSettings(preferences), kind && history(feedback), kind ? nativeCatalog(ctx.electron) : null, kind ? chatModel : undefined, tickets.issue, grown));
    });
    try {
      await gateway.listen();
      if (active !== state) return;
      fs.cpSync(path.join(ctx.pluginDir, 'engine'), folder, { recursive: true });
      gateway.publish(folder);
      state.detach = attach(ctx.electron, modules, folder);
    } catch (error) { if (active === state) this.stop(); throw error; }
  },
  stop() {
    const state = active;
    active = null;
    state?.tickets?.clear();
    state?.detach?.();
    state?.gateway?.stop();
  },
}), { advise, sources, connected, forChat, receipts, currentChatModel });
require('../_core/ai-limits').give({ sources, connected, reader, planReader });
