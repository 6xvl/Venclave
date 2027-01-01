const { choose: legacy, sizes, jobs, defaults } = require('./legacy');
const { preference, evidence } = require('./learning');
const { selectModel } = require('./models');
const { limitsOf, weigh, rank, reason, says } = require('./weights');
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
  return { effective, raw, known: Boolean(windows.length), time: limitsOf(all, now) };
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
  const candidates = [], others = [];
  for (const id of ['codex', 'claude']) {
    const { effective: used } = usage[id];
    if (!available(id) || used >= cap[id] && override !== id) continue;
    const short = clamp((used - 80) / 18), { reset, pace } = usage[id].time;
    // A wish fades when little is left.
    const factors = { split: weight[id] / 100, room: 1 - used / 100, reset, pace, wish: pref.ai === id ? ({ 'a little': .26, clearly: 1 })[pref.strength] * (1 - short ** 2 * (3 - 2 * short)) || 0 : 0, record: evidence(history, id, kind, size) };
    const sum = weigh(factors, shares);
    candidates.push({ id, ...sum, ...(override === id ? { score: Infinity } : {}), agent: id === 'claude' ? 'general-purpose' : 'providers:codex', model: model[id] });
  }
  const known = fresh && ['claude', 'codex'].every(id => by[id]?.ready && by[id].staleAt == null && usage[id].known);
  for (const l of failed ? [] : limits) {
    if (!l.ready || !l.model) continue;
    if (l.id === 'local' && job === 'read' && size === 'large' && weight.local > 0) others.push({ agent: 'providers:local', model: l.model, score: weight.local });
    if (l.id === 'deepseek' && known && weight.deepseek > 0) others.push({ agent: 'providers:deepseek', model: l.model, score: weight.deepseek, paid: true });
    if (l.own && l.share > 0 && (known || !l.paid)) others.push({ agent: `providers:${l.id}`, model: l.model, score: l.share, paid: l.paid });
  }
  const [winner, runner] = rank(candidates, others);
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
    : !rival ? 'It is the available subscription helper.'
    : { split: 'It has the higher routing share.', record: `It has a better recent record for ${topic}.`, wish: `You prefer it for ${topic}.`, pace: `${name} is being used faster than its limit lasts.`,
      room: `It has more subscription room than ${name}, which has ${Math.round(100 - usage[other].raw)}% left.`, reset: usage[winner.id].time.soonest && says(usage[winner.id].time.soonest) }[reason(winner, rival)];
  return result(route(winner), route(runner), why);
}
module.exports = { choose, sizes, jobs, defaults, pressure };
