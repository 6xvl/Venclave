// Whose a model is, also after its provider is gone. Every id that was ever ours is remembered in a file, so a chat on it is
// never taken for one with Claude. The Providers plugin writes it, and ProviderGuard goes by it when that one is off. An id
// that was never ours is Claude's, also one that nobody here has heard of.
const fs = require('fs');

const CLAUDE = /^(?:claude|anthropic|(?:default|best|opusplan|opus|sonnet|haiku|fable)(?:$|\[))/i;
const EARLIER = 'earlier';   // whose models a chat had before there was this file
const isClaude = model => CLAUDE.test(model);

// `before` is what the chats were told last, { id: { name, own, models } }: an older version left only that, and it helps when the
// file is lost.
function known(file, before = {}) {
  const open = globalThis[Symbol.for('venclave.known')] ||= new Map();   // one state for all who ask for the same file
  let data = open.get(file);
  if (!data) try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {}
  if (!data || typeof data.models !== 'object' || !data.models || typeof data.providers !== 'object' || !data.providers) data = { models: {}, providers: {} };
  open.set(file, data);
  const save = () => { fs.writeFileSync(file + '.new', JSON.stringify(data)); fs.renameSync(file + '.new', file); };
  // providers: { id: { name, own } }, models: { model: id }. One the user added has its id in front of its models: they need no list.
  const remember = (providers, models) => {
    const was = JSON.stringify(data);
    for (const [id, { name, own }] of Object.entries(providers)) data.providers[id] = own ? { name, own } : { name };
    for (const [model, id] of Object.entries(models)) if (!isClaude(model)) data.models[model] = id;
    if (JSON.stringify(data) !== was) save();
  };
  const of = model => {
    if (typeof model === 'string' && /^claude-\d+:/.test(model)) return model.split(':')[0];
    if (typeof model !== 'string' || isClaude(model)) return null;
    const id = model.replace(/\[[^\]]*\]$/, ''), first = id.slice(0, Math.max(0, id.indexOf(':')));
    if (Object.hasOwn(data.models, id)) return data.models[id];
    return Object.hasOwn(data.providers, first) && data.providers[first].own ? first : null;
  };
  for (const [id, { name, own, models }] of Object.entries(before)) {
    if (name) data.providers[id] ||= own ? { name, own } : { name };
    for (const m of models || []) if (!of(m) && !isClaude(m)) data.models[m] = id;
  }
  return {
    of, remember,
    providers: () => data.providers,
    // Once, for the time before there was this file: what the chats of now are on and isn't Claude's was ours. A company's Claude
    // can have more in front of its name.
    seed(models) {
      if (data.seeded || !Object.keys(before).length) return;   // never used: nothing was ours
      data.seeded = true;
      for (const m of models) if (typeof m === 'string' && m && !isClaude(m) && !/claude/i.test(m) && !of(m)) data.models[m] = EARLIER;
      save();
    },
  };
}

module.exports = { known, isClaude, EARLIER };
