const fs = require('fs');
const path = require('path');
const { check } = require('./github');

const { states, read, memory, write } = require('./state');

// `tell` comes before the state is written: what couldn't be told is found again in the next round.
async function round(dir, repos, get, tell, stopped = () => false, { id = 'scout', now = Date.now, record, store = states(dir) } = {}) {
  const diary = path.join(dir, `${id}.log.jsonl`);
  const { login, repos: known } = store.load(id);
  let result;
  try {
    result = await check(repos, { login, repos: known }, get);
  } catch (err) {
    result = { events: [], errors: [{ code: err.code, what: err.message }] };
  }
  const { after, events, errors = [] } = result;
  if (stopped()) return;
  await tell(events, errors);
  if (stopped()) return;
  const time = now();
  fs.mkdirSync(dir, { recursive: true });
  if (events.length || errors.length) {
    const lines = read(diary, '').trimEnd().split('\n').filter(Boolean).slice(-499);
    lines.push(JSON.stringify({ time: new Date(time).toISOString(), events, errors }));
    write(diary, lines.join('\n') + '\n');
  }
  return store.change(id, latest => ({ ...latest,
    ...(after && { login: after.login, repos: after.repos }),
    ...(record && { stats: record(latest.stats, events, errors, time) }),
  })).stats;
}

module.exports = { round, read, memory, write };
