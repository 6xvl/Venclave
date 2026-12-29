const { createHash } = require('node:crypto');
const { redact } = require('./worker');

const role = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const loginOf = item => String(item?.user?.login || '').toLowerCase();
const text = (value, max = 1000) => redact(String(value ?? '')).replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, max);
const validRepo = /^[a-z0-9]+(?:-[a-z0-9]+)*\/(?!\.{1,2}$)[a-z0-9_.-]+$/i;
const validNumber = n => Number.isSafeInteger(n) && n > 0;
const validSha = s => typeof s === 'string' && /^[a-f0-9]{40}$/i.test(s);
const failed = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'error']);
const ask = /\?|\b(?:please|could you|can you|would you|need you|request changes)\b/i;

function classify(item, { login, own, reviewers, repeated }) {
  const who = loginOf(item);
  if (who === login) return [false, 'Your own action'];
  if (repeated) return [false, 'Repeated bot comment'];
  if ((String(item.body || '').match(/@[a-z0-9-]+/gi) || []).some(name => name.toLowerCase() === `@${login}`)) return [true, 'You were mentioned'];
  if (!own) return [false, 'Discussion on someone elseâ€™s PR'];
  if (role.has(item.author_association) || reviewers.has(who)) {
    if (item.state === 'CHANGES_REQUESTED') return [true, 'Reviewer requested changes'];
    if (ask.test(item.body || '')) return [true, 'Maintainer or reviewer asked a question'];
  }
  return [false, 'No question or change request for you'];
}

async function pulls(repos, mine, before, get) {
  const login = String((await get('user')).login || '').toLowerCase();
  if (!/^[a-z0-9-]{1,39}$/.test(login)) throw Object.assign(Error('Sign in to GitHub.'), { code: 'GH_LOGIN' });
  const previous = before.pulls || {}, after = {}, events = [], skipped = [], errors = [];
  const keys = new Set(), baseline = !before.pulls;
  async function pages(route, query, select = x => x) {
    const all = [];
    for (let page = 1; page <= 10; page++) {
      const rows = select(await get(`${route}?${query}&page=${page}`));
      all.push(...rows);
      if (rows.length < 100) return all;
    }
    errors.push({ code: 'PR_PAGE_LIMIT' });
    return all;
  }
  function list(repo, items) {
    if (!validRepo.test(repo)) return;
    for (const pr of items) if (validNumber(pr.number)) keys.add(`${repo.toLowerCase()}#${pr.number}`);
  }
  try {
    if (mine) {
      for (const row of await pages('search/issues', `q=is%3Apr%20is%3Aopen%20author%3A${login}&per_page=100`, x => x.items)) {
        const repo = /^https:\/\/api\.github\.com\/repos\/([^?#]+)$/.exec(row.repository_url)?.[1];
        if (repo) list(repo, [row]);
      }
    } else for (const repo of repos) list(repo, await pages(`repos/${repo}/pulls`, 'state=open&per_page=100'));
  } catch (err) { return { after: before, errors: [{ code: err.code }], events, skipped }; }
  for (const [key, old] of Object.entries(previous)) {
    if (!old.closed && (mine ? old.own : repos.includes(key.split('#')[0]))) keys.add(key);
  }
  for (const key of keys) {
    const [repo, raw] = key.split('#'), number = Number(raw);
    if (!validRepo.test(repo) || !validNumber(number)) continue;
    const base = `repos/${repo}/pulls/${number}`, old = previous[key];
    try {
      const first = await get(base);
      if (!validSha(first.head?.sha)) throw Error('Missing head commit.');
      const sha = first.head.sha, own = loginOf(first) === login;
      if (mine && !own) continue;
      const commit = `repos/${repo}/commits/${sha}`;
      const [discussion, inline, reviews, checks, status] = await Promise.all([
        pages(`repos/${repo}/issues/${number}/comments`, 'per_page=100&sort=created&direction=desc'),
        pages(`${base}/comments`, 'per_page=100&sort=created&direction=desc'), pages(`${base}/reviews`, 'per_page=100'),
        get(`${commit}/check-runs?per_page=100&filter=latest`), get(`${commit}/status?per_page=100`),
      ]);
      const people = new Set([...reviews, ...(first.requested_reviewers || []).map(user => ({ user }))].map(loginOf).filter(Boolean));
      const reasons = [], causes = [], records = [...discussion.map(x => ['comment', x]), ...inline.map(x => ['inline', x]), ...reviews.map(x => ['review', x])];
      const closed = first.state === 'closed', conflict = first.mergeable === false;
      const state = after[key] = { own, sha, closed, conflict: conflict || (first.mergeable == null && old?.conflict), seen: {}, bots: [...(old?.bots || [])] };
      const item = (reason, details, wake) => {
        if (!old && baseline && !wake) return;
        if (wake) reasons.push(reason);
        else skipped.push({ kind: 'Skipped', repo, title: text(details, 160), reason, url: `https://github.com/${repo}/pull/${number}` });
      };
      const decisive = new Map();
      for (const row of reviews) if (['CHANGES_REQUESTED', 'APPROVED', 'DISMISSED'].includes(row.state)) decisive.set(loginOf(row), row.id);
      for (const [type, row] of records.reverse()) {
        const id = `${type}:${row.id}`, value = createHash('sha256').update(`${row.updated_at || ''} ${row.state || ''} ${row.body || ''}`).digest('hex');
        state.seen[id] = value;
        if (old?.seen?.[id] === value) continue;
        if (type === 'review' && row.state === 'CHANGES_REQUESTED' && decisive.get(loginOf(row)) !== row.id) continue;
        const bot = row.user?.type === 'Bot' || /\[bot\]$/i.test(loginOf(row));
        const fingerprint = createHash('sha256').update(`${loginOf(row)}:${text(row.body).toLowerCase()}`).digest('hex');
        const repeated = bot && state.bots.includes(fingerprint);
        if (bot && !repeated) state.bots = [...state.bots.slice(-49), fingerprint];
        const [wake, reason] = classify(row, { login, own, reviewers: people, repeated });
        if (wake) causes.push(`${type} ${text(row.id, 24)} — ${text(loginOf(row), 50)} / ${text(row.author_association || 'unknown', 30)}: ${text(row.body, 700)}`);
        item(reason, `#${number} ${loginOf(row)}: ${text(row.body, 120)}`, wake);
      }
      state.checks = {};
      const reported = [...(checks.check_runs || []).map(c => ({ key: `check:${c.app?.slug}:${c.name}`, name: c.name, state: c.status === 'completed' ? c.conclusion : 'pending' })),
        ...(status.statuses || []).map(c => ({ key: `status:${c.context}`, name: c.context, state: c.state }))];
      const runs = [...new Map(reported.reverse().map(check => [check.key, check])).values()];
      for (const check of runs) {
        state.checks[check.key] = check.state;
        if (old?.sha === sha && old?.checks?.[check.key] === check.state) continue;
        if (failed.has(check.state)) item('A check failed on the newest commit', check.name, own);
        if (check.state === 'pending') item('Check is still running', check.name, false);
      }
      if (conflict && !old?.conflict) item('Merge conflict', first.title, own);
      if (closed && !old?.closed && (!baseline || old)) item(first.merged ? 'PR merged' : 'PR closed', first.title, own);
      if (old && old.sha !== sha && !reasons.length) item(loginOf(first.head) === login ? 'Your own action' : 'New head without an item that needs you', first.title, false);
      if (!reasons.length) continue;
      const commits = old?.sha !== sha ? await get(`${base}/commits?per_page=100`) : [];
      const files = await get(`${base}/files?per_page=100`);
      const still = await get(base);
      if (still.head?.sha !== sha) { if (old) after[key] = old; else delete after[key]; continue; }
      const index = commits.findIndex(c => c.sha === old?.sha);
      const notes = commits.slice(index + 1).slice(-30).map(c => `${text(c.sha, 12)} ${text(c.commit?.message, 240)}`);
      const diff = files.map(f => `\n--- ${text(f.filename, 300)} (${text(f.status, 30)})\n${redact(String(f.patch || '(patch unavailable)'))}`).join('').slice(0, 40000);
      const turn = reasons.some(r => /review|mention|conflict|failed/i.test(r)) && !closed ? login : closed ? 'none (closed)' : 'not known';
      const dossier = [
        `# PR ${repo}#${number}: ${text(first.title, 240)}`, `State: ${first.merged ? 'merged' : first.state}; whose turn (inferred): ${turn}`,
        `Head: ${sha}`, `Reasons: ${[...new Set(reasons)].join('; ')}`, '## Checks on this head',
        ...runs.map(c => `${text(c.name, 160)}: ${text(c.state, 40)}`), '## Review and discussion (author / role)',
        ...records.slice(-40).map(([, c]) => `${text(loginOf(c), 50)} / ${text(c.author_association || 'unknown', 30)}: ${text(c.body, 700)}`),
        '## New commits (bounded)', ...notes, '## Diff (bounded; GitHub may omit patches)', diff,
      ].join('\n');
      const event = { kind: 'PR needs attention', repo, title: text(`#${number} ${first.title}`, 160), reason: [...new Set(reasons)].join('; '), url: `https://github.com/${repo}/pull/${number}`, dossier };
      if (!causes.length) events.push(event);
      for (let i = 0; i < causes.length; i += 100) events.push({ ...event, dossier: `${dossier}\n\n## Records that triggered this job\n${causes.slice(i, i + 100).join('\n')}` });
    } catch (err) {
      if (err.code === 'STOPPED') throw err;
      if (old) after[key] = old; else delete after[key];
      errors.push({ code: err.code, repo });
    }
  }
  return { after: { ...before, pulls: baseline && errors.some(e => e.code !== 'PR_PAGE_LIMIT') && !Object.keys(after).length ? undefined : after }, events, skipped: skipped.slice(-30), errors };
}

module.exports = { pulls, classify };
