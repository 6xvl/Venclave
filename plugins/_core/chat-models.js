// Model identity is independent of the model version and of the surface showing it.
const names = { claude: 'Claude', codex: 'Codex', deepseek: 'DeepSeek', qwen: 'Qwen', ollama: 'Ollama' };
const owners = new WeakMap();
function identify(model, provider) {
  if (typeof model !== 'string' || !/^[\w.:/@ \[\]-]{1,160}$/.test(model)) return null;
  const hint = String(provider || '').toLowerCase(), id = model.toLowerCase();
  const named = Object.keys(names).find(k => k !== 'ollama' && id.includes(k));
  const key = hint === 'ollama' ? (named === 'qwen' || named === 'deepseek' ? named : 'ollama')
    : hint === 'openai' ? 'codex' : Object.hasOwn(names, hint) ? hint
    : named || (/^gpt-(?!oss)/.test(id) ? 'codex' : null);
  return key && { key, name: names[key], model };
}
function recent(items, model) {
  return model ? [model, ...items.filter(other => other.key !== model.key)] : items;
}
function stack(seen, past, current) {
  const all = [...past, ...seen].sort((a, b) => (a.at || 0) - (b.at || 0));
  return recent(all.reduce(recent, []), current);
}
function register(app, owner) {
  owners.set(app, owner);
  return () => { if (owners.get(app) === owner) owners.delete(app); };
}
function currentModel(app, model) { return identify(model, owners.get(app)?.(model)); }
module.exports = { identify, recent, stack, register, currentModel };
