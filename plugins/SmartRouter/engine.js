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

module.exports = { attach, inventory };
