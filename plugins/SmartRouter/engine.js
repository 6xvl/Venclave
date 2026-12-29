const fs = require('node:fs');
const path = require('node:path');
const { engines, starters } = require('../_core/engines');

function attach(electron, modules, folder) {
  return engines(starters(electron, modules), () => null, null, folder);
}

function inventory(home) {
  try {
    const agents = JSON.parse(fs.readFileSync(path.join(home, 'Providers', 'providers.json'), 'utf8'));
    return Object.entries(agents).filter(([, a]) => !a.gone).map(([id, { name, model, models, env, own, paid, share }]) => {
      const backend = id === 'local' && /^http:\/\/127\.0\.0\.1:\d+\/(local|ollama)$/.exec(env?.ANTHROPIC_BASE_URL);
      return { id, name, model, models, ...(own && { own, paid: paid !== false, share }), ...(backend ? { list: `http://127.0.0.1:${backend[1] === 'ollama' ? 11434 : 8088}/v1/models` } : {}) };
    });
  } catch { return []; }
}

async function nativeCatalog(electron) {
  const pages = electron?.webContents?.getAllWebContents?.() ?? [];
  const reads = pages.filter(wc => !wc.isDestroyed() && /^https:\/\/claude\.ai(?:\/|$)/.test(wc.getURL())).map(async wc => {
    try {
      const data = await wc.executeJavaScript('window.__VenclaveProviders?.nativeModels?.()');
      if (typeof data?.model === 'string' && Array.isArray(data.models) && data.models.includes(data.model)) return { ...data, id: 'claude' };
    } catch {}
    throw new Error('No native model catalog');
  });
  if (!reads.length) return null;
  let timer;
  try { return await Promise.race([Promise.any(reads).catch(() => null), new Promise(resolve => { timer = setTimeout(resolve, 300, null); })]); }
  finally { clearTimeout(timer); }
}

module.exports = { attach, inventory, nativeCatalog };
