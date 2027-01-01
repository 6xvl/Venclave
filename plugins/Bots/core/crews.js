const fs = require('node:fs');
const path = require('node:path');

const BYTES = 512 * 1024, KEPT = 30;
const must = (fits, value) => { if (!fits) throw Error(); return value; };
const text = (max, min = 0) => v => must(typeof v === 'string' && v.length >= min && v.length <= max, v);
const one = (...all) => v => must(all.includes(v), v);
const time = v => must(Number.isFinite(v) && v >= 0, v);
const number = v => must(Number.isInteger(v) && v > 0, v);
const orNull = fits => v => v === null ? null : fits(v);
const list = (max, fits) => v => must(Array.isArray(v) && v.length <= max, v).map(fits);
const record = fields => v => {
  must(v && typeof v === 'object' && !Array.isArray(v));
  return Object.fromEntries(Object.entries(fields).map(([key, fits]) => [key, fits(v[key])]));
};
const id = text(200);
const shape = record({
  v: one(1),
  chat: v => must(typeof v === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(v), v),
  at: time,
  lead: record({ state: one('working', 'waiting', 'done'), now: text(200) }),
  members: list(50, record({ id: text(200, 1), parent: orNull(id), name: text(120), part: text(120), ai: text(120),
    state: one('working', 'waiting', 'done', 'failed', 'stopped', 'expected'), now: text(200), since: time })),
  jobs: list(50, record({ id: number, task: text(120), owner: orNull(id) })),
  findings: list(100, record({ n: number, by: id, name: text(120), kind: one('finding', 'failed', 'job', 'handover'), about: text(200), text: text(4000), at: time })),
});
function check(body) {
  try { return Buffer.byteLength(body) <= BYTES ? shape(JSON.parse(body)) : null; } catch { return null; }
}

// Findings may hold private text: nothing here is ever logged.
function crews(dir) {
  const all = new Map(), taken = new Map();   // chat > the rev that brought its newest one
  let rev = 0;
  const file = chat => path.join(dir, chat + '.json');
  const trim = () => {
    for (const { chat } of [...all.values()].sort((a, b) => b.at - a.at).slice(KEPT)) {
      all.delete(chat);
      taken.delete(chat);
      try { fs.rmSync(file(chat), { force: true }); } catch {}
    }
  };
  let names = [];
  try { names = fs.readdirSync(dir).filter(name => name.endsWith('.json')); } catch {}
  for (const name of names) {
    let found;
    try { const at = path.join(dir, name); if (fs.statSync(at).size <= BYTES) found = check(fs.readFileSync(at, 'utf8')); } catch {}
    if (found && name === found.chat + '.json') all.set(found.chat, found);
  }
  trim();
  // Claude's own chat behind a crew's, by either of its ids.
  const chatOf = (app, id) => {
    const found = app?.sessions?.get(id);
    if (found) return [id, found];
    return [...app?.sessions ?? []].find(([, c]) => c.cliSessionId === id || c.priorCliSessionIds?.includes(id)) ?? [];
  };
  // With the title of the chat and whether its engine runs, as far as Claude's app knows it. Without one nobody works.
  const shown = (app, crew) => {
    const [, chat] = chatOf(app, crew.chat), live = !!chat?.query;
    const members = live ? crew.members : crew.members.map(m => m.state === 'working' || m.state === 'waiting' ? { ...m, state: 'stopped' } : m);
    return { ...crew, members, title: String(chat?.title ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 150), live };
  };
  return {
    take(body) {
      const found = check(body);
      if (!found) return false;
      all.set(found.chat, found);
      taken.set(found.chat, ++rev);
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file(found.chat) + '.tmp', JSON.stringify(found));
        fs.renameSync(file(found.chat) + '.tmp', file(found.chat));
      } catch {}
      trim();
      return true;
    },
    list(app) {
      return [...all.values()].sort((a, b) => b.at - a.at).map(crew => {
        const { chat, title, live, at, members } = shown(app, crew);
        return { chat, title, live, at, members: members.length, working: members.filter(m => m.state === 'working').length };
      });
    },
    one: (app, chat) => all.has(chat) ? shown(app, all.get(chat)) : null,
    local: (app, chat) => chatOf(app, chat)[0],
    rev: chat => chat === undefined ? rev : taken.get(chat) ?? 0,
  };
}

module.exports = { crews };
