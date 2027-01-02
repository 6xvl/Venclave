// Each factor is a number from 0 to 1 (pace and record also below), times its weight; the highest sum goes first. The weights are settings.
//   split   the share the person gave it          room    what is left on its tightest limit
//   reset   how near it is to losing what is left: the part of its week that is over. A 5-hour limit that starts anew loses next to nothing, so it counts by its length
//   pace    below 0 when a limit is used faster than it lasts until its reset
//   wish    the person prefers it for this kind of work (see choose.js)     record    how its work went before
const weights = { split: 25, room: 100, reset: 150, pace: 150, wish: 240, record: 300 };
const WEEK = 168, ENOUGH = .2, hours = label => /5-hour/i.test(label) ? 5 : /week/i.test(label) ? 168 : (Number(/^(\d+) min$/.exec(label)?.[1]) || 0) / 60;

function limitsOf(windows, now = Date.now()) {
  const known = (windows ?? []).map(w => ({ ...w, unused: Math.round(100 - w.used), left: (Date.parse(w.resets) - now) / 3600000, all: hours(w.label) })).filter(w => w.left > 0 && w.all);
  // Only as much can be used before a reset as the other limits leave; with less than a fifth of it there is less and less to lose.
  const tight = Math.max(0, 1 - Math.max(0, ...(windows ?? []).map(w => w.used)) / 100), part = w => Math.min(1, w.all / WEEK), loses = w => Math.max(0, 1 - w.left / w.all) * part(w), soonest = known.toSorted((a, b) => loses(b) - loses(a))[0];
  return { reset: soonest ? Math.min(1, tight / ENOUGH) * loses(soonest) : 0, pace: Math.min(0, ...known.map(w => ((100 - w.used) / 100 - Math.min(1, w.left / w.all)) * part(w))), soonest };
}
function weigh(factors, shares) {
  const parts = Object.fromEntries(Object.entries(factors).map(([k, x]) => [k, x * (shares?.[k] ?? weights[k])]));
  return { parts, score: Object.values(parts).reduce((a, b) => a + b, 0), plain: Object.entries(parts).reduce((a, [k, x]) => k === 'reset' || k === 'pace' ? a : a + x, 0) };
}
// Time speaks only between the subscriptions: against a paid or local helper they count as they would without it, so it never makes anything cost money.
function rank(subscriptions, others) {
  const plain = subscriptions.map(c => c.plain).sort((a, b) => b - a);
  const inOrder = subscriptions.toSorted((a, b) => b.score - a.score).map((c, i) => ({ ...c, place: c.score === Infinity ? Infinity : plain[i] }));
  return [...inOrder, ...others.map(c => ({ ...c, place: c.score }))].sort((a, b) => b.place - a.place || 0);
}
// What speaks most for the first against the second.
const reason = (first, second) => Object.keys(first.parts).map(k => [k, first.parts[k] - (second.parts[k] ?? 0)]).sort((a, b) => b[1] - a[1])[0][0];
const until = h => h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`;
const says = ({ label, unused, left }) => `${unused}% of its ${{ 5: '5-hour', 168: 'weekly' }[hours(label)] ?? label} limit is unused and would be lost at the reset in ${until(left)}.`;
module.exports = { weights, limitsOf, weigh, rank, reason, says };
