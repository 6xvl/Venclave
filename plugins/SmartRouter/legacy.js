const { weights, limitsOf, weigh, rank, reason, says } = require('./weights');
const sizes = ['toggle', 'small', 'medium', 'large'];
const jobs = ['read', 'code', 'review', 'plan'];
const defaults = { claude: 20, codex: 80, local: 40, deepseek: 0, orchestrate: 80, ...weights };
const brain = 'Opus';
const legacyModel = (size, job, failed) => failed ? 'gpt-6.3-astra' : job === 'read' && size === 'large' ? 'gpt-6-luna' : size === 'large' || job === 'review' ? 'gpt-6.3-astra' : 'gpt-6.2-sol';
const binding = source => (source?.windows ?? []).filter(({ label }) => {
  if (source.id !== 'claude') return true;
  const scope = label.split('·')[1]?.trim().toLowerCase();
  return !scope || scope === 'all models' || scope.split(/[^a-z0-9]+/).includes(brain.toLowerCase());
});
function peak(source) {
  const windows = binding(source);
  return windows.length ? Math.max(...windows.map(w => w.used)) : null;
}

function choose({ size, job, limits, shares = {}, fresh = false, failed, now = Date.now() }) {
  const weight = { ...defaults, ...shares };
  const by = Object.fromEntries(limits.map(l => [l.id, l]));
  const claude = peak(by.claude), codex = peak(by.codex);
  const delegateSize = sizes[Math.max(0, sizes.indexOf(size) - (claude === null ? 1 : claude >= 95 ? 2 : claude >= weight.orchestrate ? 1 : 0))];
  const notes = [claude === null && 'Claude limit unknown.', codex === null && 'Codex limit unknown.'].filter(Boolean);
  const result = (best, next, why) => ({ best, next, delegateSize, why: [why, ...notes].join(' ') });
  if (claude >= 80 && codex >= 90) return result(null, null, 'Both subscriptions are near their limits; tell the user and wait.');
  if (job === 'plan') return result({ agent: 'this chat', model: brain }, null, 'Opus owns planning and decisions.');
  const candidates = [], others = [];
  const add = (id, agent, model, factor = 1) => {
    if (!by[id]?.ready || !(weight[id] > 0)) return;
    if (!['claude', 'codex'].includes(id)) { others.push({ agent, model, score: weight[id] * factor }); return; }
    const { reset, pace, soonest } = limitsOf(binding(by[id]), now), { parts } = weigh({ reset, pace }, shares), plain = weight[id] * factor;
    candidates.push({ agent, model, plain, parts: { plain, ...parts }, score: plain + parts.reset + parts.pace, soonest });
  };
  const model = legacyModel(size, job, failed);
  if (codex !== null && Math.max(codex, by.codex?.modelUsed?.[model] ?? 0) < 90 && by.codex?.models?.includes(model)) add('codex', 'providers:codex', model, 1 - codex / 100);
  if (claude !== null && claude < weight.orchestrate) add('claude', 'general-purpose', brain, 1 - claude / 100);
  if (job === 'read' && size === 'large' && !failed) add('local', 'providers:local', by.local?.model);
  // Those the user added in the Providers tab bring their own share.
  const added = limits.filter(l => !failed && l.own && l.ready && l.model && l.share > 0);
  const known = fresh && by.claude?.ready && by.codex?.ready && by.claude.staleAt == null && by.codex.staleAt == null && claude !== null && codex !== null;
  if (!failed && known && by.deepseek?.ready) add('deepseek', 'providers:deepseek', by.deepseek.model ?? 'deepseek-flash');
  for (const l of added) if (known || !l.paid) others.push({ agent: 'providers:' + l.id, model: l.model, score: l.share });
  if (!known && (by.deepseek?.ready && weight.deepseek > 0 || added.some(l => l.paid))) notes.push('Paid routing needs fresh, known limits for both subscriptions; tell the user.');
  const ranked = rank(candidates, others), [first, second] = ranked, early = first?.parts && second?.parts && reason(first, second) === 'reset';
  const helpers = ranked.map(({ agent, model }) => ({ agent, model }));
  // A handoff costs this chat about three steps, and the helper reads everything again. A review needs someone else.
  const own = !(failed && helpers.length) && job !== 'review' && (size === 'toggle' || size === 'small' && claude !== null && claude < weight.orchestrate);
  const [best, next] = own ? [{ agent: 'this chat', model: brain }, helpers[0]] : helpers;
  if ([best, next].some(route => route?.agent === 'providers:deepseek')) notes.push(`DeepSeek costs real money.${by.deepseek.why ? ` ${by.deepseek.why}.` : ''}`);
  for (const l of added) if (l.paid && [best, next].some(route => route?.agent === 'providers:' + l.id)) notes.push(`${l.name} costs real money.`);
  return result(best ?? null, next ?? null, own ? 'A few steps cost less here than a handoff; use a helper if it means much reading.' : best && early ? says(first.soonest) : best ? 'Highest eligible share after subscription usage; Opus stays in charge.' : 'No eligible helper; tell the user before proceeding.');
}
module.exports = { choose, legacyModel, sizes, jobs, defaults };
