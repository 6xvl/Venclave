const path = require('node:path');
// Another bot can start before the first one has unwound its SDK wrappers.
const known = new WeakMap();
// The one-shot helper owns authentication, cancellation, usage accounting and process cleanup.
function lookup(modules) {
  for (const [file, mod] of Object.entries(modules)) {
    if (!/^index\.chunk/.test(path.basename(file))) continue;
    const functions = obj => Object.values(obj || {}).filter(f => typeof f === 'function');   // some of them are getters
    const run = functions(mod.exports).find(f => /persistSession:\s*(?:!1|false)/.test(f) && /settingSources:\s*\[\]/.test(f) && /owner\.stillHolds/.test(f) && /canUseTool/.test(f));
    if (!run) continue;
    if (known.has(run)) return known.get(run);
    // Its helpers are other parts of the app beside it. In the app `children` is empty. Two that fit: better none than the wrong one.
    const deps = Object.entries(modules).filter(([other]) => path.dirname(other) === path.dirname(file)).map(([, m]) => m.exports);
    const one = all => new Set(all).size === 1 ? all[0] : undefined;
    const owner = one(deps.flatMap(functions).filter(f => /stillHolds:/.test(f) && /accountUuid/.test(f)));
    const spawn = one(deps.filter(d => typeof d?.s === 'function' && /spawnClaudeCodeProcess/.test(d.s)));
    const ledger = one(deps.filter(d => typeof d?.r === 'function' && /\.origin/.test(d.r) && /onResult|\.usage/.test(d.r)));
    if (owner && spawn && ledger) {
      const engine = { run, owner, spawn, ledger };
      known.set(run, engine);
      return engine;
    }
  }
}

const engine = require('./point')('bot engine', 'running bots', ['persistSession:', 'settingSources:', 'owner.stillHolds', 'canUseTool', 'stillHolds:', 'accountUuid', 'spawnClaudeCodeProcess', '.origin']);
function find(modules, ctx) {
  try { return engine.check(ctx, lookup(modules)); } catch (e) { engine.check(ctx); throw e; }
}
module.exports = { engine, find };
