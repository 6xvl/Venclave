const assert = require('node:assert/strict');
const { pulls } = require('../core/pulls');
const { followed, describes, hasWatches } = require('../core/watches');

(async () => {
  const tick = Date.now(), key = 'me/garden#1', repo = 'https://api.github.com/repos/me/garden';
  const bot = { projects: ['me/pond'], mine: true, watch: [key, 'me/garden#2'] };
  const say = (bot, saved) => followed(bot, saved).map(describes).filter(Boolean).join(', ');
  assert.match(say(bot, {}), /your pull requests/);
  const saved = { pulls: { [key]: { own: true }, 'me/garden#2': { closed: true } } };
  assert.equal(say(bot, saved), '1 pull request');
  assert.equal(say({ ...bot, skip: ['me/garden'] }, saved), 'your pull requests');
  assert(hasWatches(followed({ mine: true }, { pulls: {} })), 'none open now, but one can come');
  const once = { watch: ['me/garden#2'] };
  assert(hasWatches(followed(once, saved)), 'a closed one can be opened again'); assert(!hasWatches(followed({ ...once, skip: ['me/garden'] }, saved)));
  let fail = false, date = tick - 1;
  const calls = [];
  const get = async route => {
    calls.push(route);
    if (route === 'user') return { login: 'me' };
    if (route.startsWith('search/issues')) return { items: route.includes('%3Aopen') ? [{ repository_url: repo, number: 1 }] : [] };
    if (route.endsWith('/pulls/1')) {
      if (fail) throw Error('offline');
      return { user: { login: 'me' }, head: { sha: 'a'.repeat(40) }, state: 'open', created_at: new Date(tick - 1000).toISOString(), mergeable: false };
    }
    if (route.includes('/issues/1/comments')) return [{ id: 1, user: { login: 'keeper' }, body: '@me can you look?', created_at: new Date(date).toISOString() }];
    if (route.includes('/check-runs')) return { check_runs: [{ name: 'Build', status: 'completed', conclusion: 'failure' }] };
    return [];
  };
  const look = (before, watch = [], skip = []) => pulls([], true, before, get, tick, watch, skip);
  assert.equal((await look({})).events.length, 0);
  assert.equal((await look({ pulls: {}, pullSince: tick }, [key])).events.length, 0);
  fail = true;
  const unread = await look({});
  fail = false; date = tick + 1;
  const retry = await look(unread.after);
  assert.equal(retry.events[0]?.reason, 'You were mentioned');
  calls.length = 0;
  await look(retry.after, [key], ['me/garden']);
  assert(!calls.some(route => route.startsWith('repos/')));
  // A chosen one: talk from before it was chosen stays silent, talk after that is told, also when the first read failed.
  const chosen = (before, at) => pulls([], false, before, get, at, [key]);
  for (const start of [{}, { pulls: {}, pullSince: tick }, { pulls: { [key]: { reset: true } }, pullSince: tick }, { pulls: { [key]: { reset: true, closed: true } }, pullSince: tick }]) {
    fail = true; const failed = await chosen(start, tick + 10); const again = await chosen(failed.after, tick + 15);
    fail = false; date = tick + 5; assert.equal((await chosen(again.after, tick + 30)).events.length, 0, 'from before');
    date = tick + 20; const heard = await chosen(again.after, tick + 30);
    assert.equal(heard.events[0]?.reason, 'You were mentioned'); assert.equal((await chosen(heard.after, tick + 40)).events.length, 0, 'once');
  }
  // Opened again, in a state that knows only that it was closed.
  const reopened = { pulls: { [key]: { own: true, sha: 'a'.repeat(40), closed: true, closedAt: tick } }, pullSince: tick + 50 };
  date = tick - 5; assert.equal((await chosen(reopened, tick + 60)).events.length, 0);
  date = tick + 5; assert.equal((await chosen(reopened, tick + 60)).events[0]?.reason, 'You were mentioned');
  date = tick + 1;
  const newPR = await look({ pulls: {}, pullSince: tick - 1000 });
  assert.match(newPR.events[0]?.reason, /You were mentioned.*check failed.*Merge conflict/);
})().catch(err => { console.error(err); process.exitCode = 1; });
