// What a subscription has left is lost at its reset: the sooner that is, the more it counts (from two days before). It counts nothing
// when one of its limits is used faster than it lasts or has no known reset, so this week's share is never gone on the first days.
const SOON = 48, hours = label => /5-hour/i.test(label) ? 5 : /week/i.test(label) ? 168 : (Number(/^(\d+) min$/.exec(label)?.[1]) || 0) / 60;

function spare(windows, now = Date.now()) {
  let most = { points: 0 };
  for (const w of windows ?? []) {
    const left = (Date.parse(w.resets) - now) / 3600000, all = hours(w.label), unused = 100 - w.used;
    if (!(left > 0) || !all) { if (w.used > 0) return { points: 0 }; continue; }
    if (unused < Math.min(1, left / all) * 100) return { points: 0 };
    const points = unused * Math.max(0, 1 - left / SOON);
    if (points > most.points) most = { points, label: w.label, unused: Math.round(unused), left };
  }
  return most;
}
const until = h => h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : `${Math.round(h)} h`;
const says = ({ label, unused, left }) => `${unused}% of its ${{ 5: '5-hour', 168: 'weekly' }[hours(label)] ?? label} limit is unused and would be lost at the reset in ${until(left)}.`;
module.exports = { spare, says };
