const { choose: legacy, sizes, jobs, defaults } = require('./legacy');
const { preference, evidence } = require('./learning');
const { selectModel } = require('./models');
const { spare, says } = require('./spare');
const clamp = x => Math.max(0, Math.min(1, x));

function applicable(source, model) {
  return (source?.windows ?? []).filter(({ label }) => {
    if (source.id !== 'claude') return true;
    const scope = label.split('·')[1]?.trim().toLowerCase();
    if (!scope || scope === 'all models' || scope === model?.toLowerCase()) return true;
    return scope.split(/[^a-z0-9]+/).some(word => /^(opus|sonnet|haiku|fable)$/.test(word) && model?.toLowerCase().split(/[^a-z0-9]+/).includes(word));
  });
}

function pressure(source, model, now) {
  const windows = applicable(source, model);
  const scoped = source?.modelWindows?.[model];
  const used = scoped?.length ? [0, ...scoped.map(w => w.used)] : [source?.modelUsed?.[model] ?? 0];
  const all = [...windows, ...(scoped ?? [])];
  const raw = Math.max(...used, ...all.map(w => w.used));
  const effective = Math.max(scoped?.length ? 0 : used[0], ...all.map(w => {
    const remaining = Date.parse(w.resets) - now;
    return w.used * (remaining > 0 ? clamp(remaining / 3600000) : 1);
  }));
  return { effective, raw, known: Boolean(windows.length), spare: spare(all, now) };
}

function choose(input) {
  if (!input.kind) return legacy(input);
  const { size, job, kind, limits, shares, fresh, preferences, history, chatModel, failed, now = Date.now() } = input;
  const weight = { ...defaults, ...shares };
  const by = Object.fromEntries(limits.map(l => [l.id, l]));
  const tier = failed || size === 'large' || job === 'review' || kind === 'review' ? 'strong' : 'middle';
  const model = { claude: selectModel(by.claude, tier) ?? 'Opus', codex: selectModel(by.codex, tier) };
  const usage = Object.fromEntries(Object.keys(model).map(id => [id, pressure(by[id], model[id], now)]));
  const cap = { claude: 95, codex: 90 };
  const pref = preference(kind, preferences);
  const available = id => by[id]?.ready && model[id] && weight[id] > 0 && usage[id].known && usage[id].raw < 100;
  const override = pref.strength === 'always' && available(pref.ai) ? pref.ai : null;
  const chat = pressure(by.claude, chatModel, now);
  const delegateSize = sizes[Math.max(0, sizes.indexOf(size) - (!chat.known ? 1 : chat.effective >= 95 ? 2 : chat.effective >= weight.orchestrate ? 1 : 0))];
  const result = (best, next, why) => ({ best: best ?? null, next: next ?? null, delegateSize, why });
  if (!override && usage.claude.effective >= cap.claude && usage.codex.effective >= cap.codex) return result(null, null, 'Both subscriptions are near their limits; tell the user and wait.');
  const candidates = [];
  for (const id of ['codex', 'claude']) {
    const { effective: used } = usage[id];
    if (!available(id) || used >= cap[id] && override !== id) continue;
    const strength = pref.ai === id ? ({ 'a little': 61, clearly: 175 })[pref.strength] ?? 0 : 0;
    const short = clamp((used - 80) / 20);
    // Score = share/4 + (100 - used) + strength * (1 - short² * (3 - 2 * short)) + learned + what would be lost at a reset; short = clamp((used - 80)/20, 0, 1).
    const bonus = strength * (1 - short ** 2 * (3 - 2 * short));
    const learned = 220 * evidence(history, id, kind, size);
    const lost = pref.strength === 'clearly' && pref.ai !== id ? 0 : usage[id].spare.points;
    candidates.push({ id, score: override === id ? Infinity : weight[id] / 4 + 100 - used + bonus + learned + lost, learned, bonus, lost,
      agent: id === 'claude' ? 'general-purpose' : 'providers:codex', model: model[id] });
  }
  const known = fresh && ['claude', 'codex'].every(id => by[id]?.ready && by[id].staleAt == null && usage[id].known);
  for (const l of failed ? [] : limits) {
    if (!l.ready || !l.model) continue;
    if (l.id === 'local' && job === 'read' && size === 'large' && weight.local > 0) candidates.push({ agent: 'providers:local', model: l.model, score: weight.local });
    if (l.id === 'deepseek' && known && weight.deepseek > 0) candidates.push({ agent: 'providers:deepseek', model: l.model, score: weight.deepseek, paid: true });
    if (l.own && l.share > 0 && (known || !l.paid)) candidates.push({ agent: `providers:${l.id}`, model: l.model, score: l.share, paid: l.paid });
  }
  candidates.sort((a, b) => b.score - a.score);
  const [winner, runner] = candidates;
  const route = c => c && ({ agent: c.agent, model: c.model });
  if (!override && !(failed && winner) && job !== 'review' && kind !== 'review' && ['toggle', 'small'].includes(size) && chatModel && by.claude?.ready && chat.known && chat.raw < 100 && chat.effective < weight.orchestrate)
    return result({ agent: 'this chat', model: chatModel }, route(winner), 'A handoff would take longer than the change.');
  if (!winner) return result(null, null, 'No eligible helper; tell the user before proceeding.');
  if (!winner.id) return result(route(winner), route(runner), winner.paid ? 'It is the highest-ranked eligible paid helper.' : 'It is the highest-ranked eligible helper.');
  const other = winner.id === 'claude' ? 'codex' : 'claude';
  const rival = candidates.find(c => c.id === other);
  const name = other === 'claude' ? 'Claude' : 'Codex';
  const topic = { ui: 'UI', debug: 'debugging', plan: 'planning' }[kind] ?? kind;
  const why = override ? `You always prefer it for ${topic}.`
    : usage[other].known && (usage[other].raw >= 100 || usage[other].effective >= cap[other]) ? `${name} has ${Math.round(100 - usage[other].raw)}% left on its tightest limit.`
    : rival && winner.lost && winner.score - winner.lost <= rival.score ? says(usage[winner.id].spare)
    : rival && winner.learned > rival.learned && winner.score - rival.score <= winner.learned - rival.learned ? `It has a better recent record for ${topic}.`
    : winner.bonus ? `You prefer it for ${topic}.`
    : rival && usage[winner.id].effective < usage[other].effective ? `It has more subscription room than ${name}, which has ${Math.round(100 - usage[other].raw)}% left.`
    : rival ? 'It has the higher routing share.' : 'It is the available subscription helper.';
  return result(route(winner), route(runner), why);
}
module.exports = { choose, sizes, jobs, defaults, pressure };
