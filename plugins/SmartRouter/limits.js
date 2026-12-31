const { spawn, execFile } = require('node:child_process');
const { loadedModule, unloadedModule } = require('../_core/Claude/App/app-modules');

const ids = { claude: ['Claude', 'subscription'], codex: ['Codex', 'subscription'], local: ['Qwen', 'free'], deepseek: ['DeepSeek', 'money'] };
const percent = x => typeof x === 'number' && Number.isFinite(x) && x >= 0;
function windowOf(label, used, reset) {
  if (!percent(used)) return [];
  const ms = typeof reset === 'number' && reset > 0 ? reset * 1000 : typeof reset === 'string' ? Date.parse(reset) : NaN;
  return [{ label, used: Math.min(100, used), resets: Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : null }];
}

const readsPlan = api => typeof api?.readPlanUsage === 'function' && typeof api.readGatewayUsage !== 'function';
function planReader(modules, load) {
  const written = text => text.includes('exports.readPlanUsage=') && !text.includes('exports.readGatewayUsage=');
  let search;   // one at a time, also when it takes longer than an answer may
  return async () => loadedModule(modules, readsPlan) ?? (search ??= unloadedModule(modules, load, readsPlan, written).finally(() => { search = null; }));
}

async function claude(findPlan) {
  const read = await (await findPlan())?.readPlanUsage();
  const rates = read?.kind === 'ok' && read.usage?.rate_limits;
  if (!rates) return [];
  const row = (label, entry) => windowOf(label, entry?.utilization, entry?.resets_at);
  return [...row('5-hour limit', rates.five_hour), ...row('Weekly · all models', rates.seven_day),
    ...Object.keys(rates).filter(key => /^seven_day_[a-z]+$/.test(key)).flatMap(key => {
      const family = key.slice('seven_day_'.length);
      return row(`Weekly · ${family[0].toUpperCase()}${family.slice(1)}`, rates[key]);
    }), ...(Array.isArray(rates.model_scoped) ? rates.model_scoped.flatMap(entry =>
      typeof entry?.display_name === 'string' && /^[\w .-]{1,50}$/.test(entry.display_name) ? row(`Weekly · ${entry.display_name}`, entry) : []) : [])];
}

// A further Claude account, from what its own answers told (the Limits plugin keeps that). In place of the first account's
// reading, for a chat on that account: its helpers run on the same one.
function further(seen, { id, name }, now = Date.now()) {
  const last = seen?.[id], at = Number.isFinite(last?.at) && last.at <= now ? last.at : 0, old = now - at > 600000;
  const kept = (Array.isArray(last?.windows) ? last.windows : []).filter(Boolean), over = w => !(Date.parse(w.resets) > now);
  // A limit is full again after its reset, but in old numbers nobody knows what was used since.
  const windows = old && kept.some(over) ? [] : kept.flatMap(w => windowOf(w.label === 'five_hour' ? '5-hour limit' : 'Weekly · all models', over(w) && w.resets ? 0 : w.used, over(w) ? null : w.resets));
  return { id: 'claude', name, kind: 'subscription', windows, ready: windows.length > 0, why: windows.length ? 'its own answers' : 'unknown', ...(windows.length && old && { staleAt: at }) };
}

function codex(signal, folder) {
  return new Promise((resolve, reject) => {
    const win = process.platform === 'win32';
    const child = spawn('codex', ['app-server'], { env: folder ? { ...process.env, CODEX_HOME: folder } : process.env, shell: win, detached: !win, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let ended = false, buffer = '', initialized = false;
    const finish = (err, value) => {
      if (ended) return;
      ended = true;
      signal.removeEventListener('abort', abort);
      if (child.pid) {
        if (win) execFile('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, () => child.kill());
        else try { process.kill(-child.pid, 'SIGKILL'); } catch {}
      }
      child.stdin.destroy(); child.stdout.destroy();
      if (err) reject(err); else resolve(value);
    };
    const abort = () => finish(new Error('timeout'));
    const say = value => child.stdin.write(JSON.stringify(value) + '\n');
    child.on('error', finish).on('exit', () => finish(new Error('closed')));
    child.stdin.on('error', finish);
    signal.addEventListener('abort', abort, { once: true });
    child.stdout.setEncoding('utf8').on('data', text => {
      buffer += text;
      if (buffer.length > 256 * 1024) return finish(new Error('oversize response'));
      const lines = buffer.split('\n'); buffer = lines.pop();
      for (const line of lines) {
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m?.id === 1 && !initialized) {
          if (m.error) return finish(new Error('initialize failed'));
          initialized = true; say({ method: 'initialized' }); say({ id: 2, method: 'account/rateLimits/read', params: null });
        }
        if (m?.id === 2 && initialized) return finish(null, m.result);
      }
    });
    if (signal.aborted) abort();
    else say({ id: 1, method: 'initialize', params: { clientInfo: { name: 'smart-router', title: 'Smart Router', version: '1' } } });
  });
}

function codexWindows(rates) {
  return ['primary', 'secondary'].flatMap(key => {
    const w = rates?.[key];
    return windowOf(w?.windowDurationMins === 10080 ? 'weekly' : Number.isSafeInteger(w?.windowDurationMins) && w.windowDurationMins > 0 ? `${w.windowDurationMins} min` : key, w?.usedPercent, w?.resetsAt);
  });
}

const blocked = value => value?.ordinaryUsageAllowed === false || value?.rateLimitReachedType != null;
const blockedLimits = value => [value, value?.primary, value?.secondary].some(blocked);
function codexLimits(result) {
  const rates = result?.rateLimits;
  const windows = codexWindows(rates);
  if (blocked(result) || blockedLimits(rates)) {
    windows.push(...windowOf('account blocked', 100, null));
  }
  const scoped = Object.entries(result?.rateLimitsByLimitId ?? {}).filter(([key]) => /^gpt-[a-z0-9.-]+$/.test(key));
  const modelUsed = Object.fromEntries(scoped.map(([key, value]) => [key, blockedLimits(value) ? 100 : Math.max(0, ...codexWindows(value).map(w => w.used))]));
  const modelWindows = Object.fromEntries(scoped.map(([key, value]) => [key, blockedLimits(value) ? windowOf('model blocked', 100, null) : codexWindows(value)]));
  return { windows, modelUsed, modelWindows };
}

async function loaded(provider, signal, get = fetch) {
  const origin = provider?.list === 'http://127.0.0.1:11434/v1/models' ? 'http://127.0.0.1:11434'
    : provider?.list === 'http://127.0.0.1:8088/v1/models' ? 'http://127.0.0.1:8088' : null;
  const model = provider?.real ?? provider?.model;
  if (!origin || typeof model !== 'string' || !model) return false;
  const matches = value => typeof value === 'string' && (provider.real ? value === model : value.split(/[\\/]/).pop().replace(/\.gguf$/i, '').replace(/[^A-Za-z0-9._:-]+/g, '-') === model);
  const ollama = origin.endsWith(':11434');
  const response = await get(origin + (ollama ? '/api/ps' : '/props'), { signal, redirect: 'error' });
  if (!response.ok) return false;
  const data = await response.json();
  return ollama ? Array.isArray(data?.models) && data.models.some(m => m?.size_vram > 0 && (matches(m.name) || matches(m.model)))
    : matches(data?.model_path);
}

function gpu(signal) {
  return new Promise((resolve, reject) => execFile('nvidia-smi', ['--query-gpu=utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'], { signal, windowsHide: true }, (error, stdout) => error ? reject(error) : resolve(stdout)));
}
function gpuReady(text) {
  const rows = String(text).trim().split(/\r?\n/);
  // Without model-to-GPU mapping, only trust a single card. Used VRAM already includes the loaded model.
  const row = rows.length === 1 && /^(\d+),\s*(\d+),\s*(\d+)$/.exec(rows[0]);
  if (!row) return { ready: false, why: 'GPU headroom unknown' };
  const [, load, used, total] = row.map(Number);
  const ready = load <= 35 && total - used >= Math.max(2048, total * 0.2);
  return { ready, why: ready ? 'GPU has spare capacity' : 'GPU busy or low on free VRAM' };
}

const walletUnknown = 'balance unknown; paid';
const amount = value => typeof value === 'string' && /^-?\d{1,24}(?:\.\d{1,12})?$/.test(value);
async function wallet(signal, { connected, key, get = fetch }) {
  if (!connected) return { ready: false, why: 'not connected; paid' };
  const unknown = { ready: false, why: walletUnknown };
  try {
    const secret = key();
    if (!secret || signal.aborted) return unknown;
    const response = await get('https://api.deepseek.com/user/balance', {
      method: 'GET', headers: { Authorization: `Bearer ${secret}` }, signal, redirect: 'error',
    });
    if (!response.ok) return unknown;
    const { is_available, balance_infos } = await response.json();
    if (typeof is_available !== 'boolean' || !Array.isArray(balance_infos) || !balance_infos.length) return unknown;
    const seen = new Set(), balances = [];
    let positive = false;
    for (const entry of balance_infos) {
      const { currency, total_balance, granted_balance, topped_up_balance } = entry ?? {};
      if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || seen.has(currency) ||
          ![total_balance, granted_balance, topped_up_balance].every(amount)) return unknown;
      seen.add(currency);
      balances.push(`${total_balance} ${currency} left`);
      positive ||= Number(total_balance) > 0;
    }
    const why = `${balances.join(', ')} (paid)`;
    return why.includes(secret) ? unknown : { ready: is_available && positive, why };
  } catch { return unknown; }
}

function reader(sources, timeout = 3500) {
  const cache = new Map(), good = new Map();
  const notReset = reading => reading.windows.every(w => !w.resets || Date.parse(w.resets) > Date.now());
  function fallback(id, result) {
    if (!notReset(result)) return { ...result, windows: [], ready: false, why: 'unknown' };
    const saved = good.get(id);
    return !result.ready && result.why === 'unknown' && saved && Date.now() - saved.at <= 600000 && notReset(saved.result)
      ? { ...saved.result, staleAt: saved.at } : result;
  }
  function one(id, source, fresh) {
    const saved = cache.get(id);
    if (saved && (saved.until === Infinity || (saved.until > Date.now() && (saved.failed || !fresh) && notReset(saved.result)))) {
      return saved.value.then(result => fallback(id, result));
    }
    const controller = new AbortController();
    const [name, kind] = ids[id] || [source.name, source.kind];
    const unknown = { id, name, kind, windows: [], ready: false, why: id === 'deepseek' ? walletUnknown : 'unknown' };
    let timer;
    const entry = { until: Infinity };
    entry.value = Promise.race([
      new Promise(resolve => { timer = setTimeout(() => { controller.abort(); resolve(unknown); }, timeout); }),
      Promise.resolve().then(() => (source.read || source)(controller.signal)).then(result => ({ ...unknown, ...result }), () => unknown),
    ]).then(result => {
      clearTimeout(timer);
      entry.result = result;
      entry.failed = !result.ready && result.why === 'unknown';
      if (kind === 'subscription' && result.ready && result.windows.length && notReset(result)) good.set(id, { result, at: Date.now() });
      entry.until = Date.now() + (id === 'local' ? 5000 : 15000);
      return result;
    });
    cache.set(id, entry);
    return entry.value.then(result => fallback(id, result));
  }
  return (fresh = false) => Promise.all(Object.entries(typeof sources === 'function' ? sources() : sources).map(([id, source]) => one(id, source, fresh && (ids[id]?.[1] || source.kind) !== 'free')));
}
module.exports = { wallet, reader, claude, further, planReader, codex, codexWindows, codexLimits, loaded, gpu, gpuReady };
