const { createHash } = require('node:crypto');

const AT_ONCE = 20;
const FIELDS = `fragment m on PullRequest{state updatedAt headRefOid mergeable
comments(last:100){totalCount nodes{databaseId updatedAt}} reviews(last:100){totalCount nodes{databaseId state updatedAt}}
reviewThreads(last:50){totalCount nodes{comments(last:20){totalCount nodes{databaseId updatedAt}}}}
commits(last:1){nodes{commit{oid statusCheckRollup{contexts(first:100){totalCount nodes{__typename ... on CheckRun{name status conclusion} ... on StatusContext{context state}}}}}}}}`;

const PROJECT = '[a-z0-9]+(?:-[a-z0-9]+)*/(?!\\.{1,2}(?:#|$))[a-z0-9_.-]+';
const parts = { keys: new RegExp(`^${PROJECT}#[1-9]\\d{0,9}$`, 'i'), repos: new RegExp(`^${PROJECT}$`, 'i'), mine: /^(?:open|\d{4}-\d{2}-\d{2})$/ };

// What `look?...` asks for: marks of pull requests (`keys`), and the lists of the person's own ones (`mine`, closed ones since that day) or of projects.
function asked(endpoint) {
  if (!endpoint.startsWith('look?')) return;
  const wanted = {};
  for (const part of endpoint.slice(5).split('&')) {
    const [name, text = ''] = part.split('='), values = text.split(',');
    if (!Object.hasOwn(parts, name) || wanted[name] || values.length > (name === 'mine' ? 1 : AT_ONCE) || !values.every(value => parts[name].test(value))) return;
    wanted[name] = values;
  }
  return wanted;
}

const ROW = 'number updatedAt closedAt mergedAt repository{nameWithOwner}';
const at = key => { const [, owner, name, number] = /^([^/]+)\/([^#]+)(?:#(\d+))?$/.exec(key); return { from: `repository(owner:"${owner}",name:"${name}")`, number }; };
const search = (name, words) => `${name}:search(type:ISSUE,first:100,query:"is:pr author:@me ${words}"){totalCount:issueCount nodes{... on PullRequest{${ROW}}}}`;

function question({ keys = [], repos = [], mine }) {
  const list = (states, by) => `pullRequests(states:[${states}],first:100,orderBy:{field:${by},direction:DESC}){totalCount nodes{${ROW}}}`;
  return `query{viewer{login} ${[
    ...keys.map((key, i) => `p${i}:${at(key).from}{pullRequest(number:${at(key).number}){...m}}`),
    ...repos.map((repo, i) => `r${i}:${at(repo).from}{open:${list('OPEN', 'CREATED_AT')} closed:${list('CLOSED,MERGED', 'UPDATED_AT')}}`),
    ...(mine ? [search('open', 'is:open')] : []), ...(mine && mine[0] !== 'open' ? [search('closed', `is:closed updated:>=${mine[0]} sort:updated-desc`)] : []),
  ].join(' ')}} ${keys.length ? FIELDS : ''}`;
}

const whole = list => Array.isArray(list?.nodes) && list.nodes.length === list.totalCount && list.nodes.every(Boolean);

// Nothing where the answer is not complete: then the pull request is read in full.
function markOf(pr) {
  const commit = pr?.commits?.nodes?.[0]?.commit, checks = commit?.statusCheckRollup;
  if (pr?.state !== 'OPEN' || !commit || ![pr.comments, pr.reviews, pr.reviewThreads].every(whole)) return;
  if (!pr.reviewThreads.nodes.every(thread => whole(thread.comments)) || checks && !whole(checks.contexts)) return;
  return { mergeable: { MERGEABLE: true, CONFLICTING: false }[pr.mergeable], mark: createHash('sha256').update(JSON.stringify(pr)).digest('hex'), checks: (checks?.contexts.nodes || []).map(c => ({ name: c.name || c.context, state: String(c.conclusion || c.state || '').toLowerCase() })) };
}

const row = pr => ({ number: pr.number, updated_at: pr.updatedAt, closed_at: pr.closedAt, merged_at: pr.mergedAt, repository_url: `https://api.github.com/repos/${pr.repository.nameWithOwner}` });

// Everything a look needs to know first, in one question for up to 20 pull requests. Gives back their marks, and `get`, which has
// the lists already. What is missing or not complete is not in them, so it is asked for one by one.
async function glance({ keys, repos, mine, since }, get) {
  const marked = {}, ready = new Map();
  const day = since == null ? 'open' : new Date(since).toISOString().slice(0, 10);
  const lists = mine ? [`mine=${day}`] : repos.length && repos.length <= AT_ONCE ? [`repos=${repos.join(',')}`] : [];
  for (let from = 0; from < keys.length || !from && lists.length; from += AT_ONCE) {
    const some = keys.slice(from, from + AT_ONCE), extra = from ? [] : lists;
    try {
      const { data, errors = [] } = await get(`look?${[...(some.length ? [`keys=${some.join(',')}`] : []), ...extra].join('&')}`);
      const good = (name, value) => errors.some(e => !e.path || e.path[0] === name) ? undefined : value(data?.[name]);
      some.forEach((key, i) => { marked[key] = good(`p${i}`, x => markOf(x?.pullRequest)); });
      const keep = (route, list, closed, wrap = rows => rows) => {
        // Never mixed with a second page from elsewhere: whole, or reaching back to before the last look.
        const enough = closed && list?.nodes?.length && list.nodes.every(Boolean) && Date.parse(list.nodes.at(-1).updatedAt) < since;
        if (whole(list) || enough) ready.set(route, wrap(list.nodes.map(row)));
      };
      const login = String(good('viewer', x => x?.login) || '').toLowerCase();
      if (login) ready.set('user', { login });
      if (mine && login && extra.length) {
        const base = 'search/issues?q=is%3Apr%20is%3A';
        keep(`${base}open%20author%3A${login}&per_page=100&page=1`, good('open', x => x), false, items => ({ items }));
        if (since != null) keep(`${base}closed%20author%3A${login}%20updated%3A%3E%3D${day}&sort=updated&order=desc&per_page=100&page=1`, good('closed', x => x), true, items => ({ items }));
      } else if (!mine && extra.length) repos.forEach((repo, i) => {
        keep(`repos/${repo}/pulls?state=open&per_page=100&page=1`, good(`r${i}`, x => x?.open), false);
        keep(`repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1`, good(`r${i}`, x => x?.closed), true);
      });
    } catch (err) { if (err.code === 'STOPPED') throw err; }
  }
  return { marked, get: async route => ready.has(route) ? ready.get(route) : get(route) };
}

module.exports = { asked, question, glance };
