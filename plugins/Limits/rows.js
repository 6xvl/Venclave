// What the popup shows, made from what was read.
const NAMES = { five_hour: '5 hours', seven_day: 'Week', '5-hour limit': '5 hours', 'Weekly · all models': 'Week', weekly: 'Week', '300 min': '5 hours', 'account blocked': 'Blocked', 'model blocked': 'This model is blocked' };
const label = name => NAMES[name] || name.replace(/^Weekly · /, 'Week, ').replace(/^(primary|secondary)$/, 'Limit');

// The limits that came with an answer: [{ label, used, resets }], or null when it had none.
function carried(info) {
  const windows = Object.entries(info?.unifiedWindows ?? {}).filter(([key, w]) => NAMES[key] && Number.isFinite(w?.utilization) && w.utilization >= 0)
    .map(([key, w]) => ({ label: key, used: Math.min(100, Math.round(w.utilization * 100)), resets: Number.isFinite(w.resetsAt) && w.resetsAt > 0 && w.resetsAt < 8.64e12 ? new Date(w.resetsAt * 1000).toISOString() : null }));
  return windows.length ? windows : null;
}

// After its reset a limit is full again, until the next answer says otherwise.
const present = (w, now) => {
  const over = w.resets && Date.parse(w.resets) <= now;
  return { label: label(w.label), left: Math.max(0, Math.round(100 - (over ? 0 : w.used))), resets: over ? null : w.resets };
};

// "2.44 USD left, 0.00 CNY left (paid)": an empty purse beside a filled one says nothing.
function balance(why) {
  const all = why.replace(/ \(paid\)$/, '').split(', '), filled = all.filter(x => parseFloat(x) !== 0);
  return (filled.length ? filled : all.slice(0, 1)).join(', ') + ', paid as you go';
}

// accounts: Claude's further ones [{ id, name }]; seen: id -> { at, windows }; read: Smart Router's readings, from the time `readAt`; here and
// model: the chat's. A limit that only this model has counts too.
function rowsOf({ accounts, seen, read, readAt, here, model, logo = () => '', now = Date.now() }) {
  const row = (id, name, windows, why, at) => ({ id, name, logo: logo(id, name), here: id === here, windows: windows.map(w => present(w, now)), why, at: at ?? null });
  const further = accounts.map(({ id, name }) => {
    const last = seen[id];
    return row(id, name, last?.windows ?? [], last ? '' : 'Shows after its next answer', last?.at);
  });
  const others = read.filter(r => r.id !== 'local' && !/^not connected/.test(r.why ?? '')).map(r => {
    const own = r.id === here && Object.hasOwn(r.modelWindows ?? {}, model) ? r.modelWindows[model].map(w => ({ ...w, label: w.label === 'model blocked' ? w.label : `${label(w.label)}, this model` })) : [];
    const windows = [...r.windows, ...own], money = r.kind === 'money', known = money ? /\d/.test(r.why ?? '') : windows.length;
    return row(r.id, r.name, windows, known ? (money ? balance(r.why) : '') : r.reading ? 'Reading…' : money ? 'Balance unknown' : "Couldn't be read just now", known ? r.staleAt ?? readAt : null);
  });
  const rows = [...others.filter(r => r.id === 'claude'), ...further, ...others.filter(r => r.id !== 'claude')];
  return [...rows.filter(r => r.here), ...rows.filter(r => !r.here)];
}
module.exports = { carried, rowsOf };
