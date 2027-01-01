const { createHash } = require('node:crypto');
const { redact } = require('./worker');
const { glance } = require('./marks');
const { words, marks } = require('./words');

const role = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const loginOf = item => String(item?.user?.login || '').toLowerCase();
const text = (value, max = 1000) => redact(String(value ?? '')).replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, max);
const validRepo = /^[a-z0-9]+(?:-[a-z0-9]+)*\/(?!\.{1,2}$)[a-z0-9_.-]+$/i;
const validNumber = n => Number.isSafeInteger(n) && n > 0;
const validSha = s => typeof s === 'string' && /^[a-f0-9]{40}$/i.test(s);
const failed = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'error']);
const ask = /\?|\b(?:please|could you|can you|would you|need you|request changes)\b/i;

const isBot = item => item.user?.type === 'Bot' || /\[bot\]$/i.test(loginOf(item));
const plain = new Set(['PR approved', 'Maintainer or reviewer commented']);

const { included, keyList } = require('./watches');
const watchKeys = values => keyList(values);

function classify(item, { login, own, watched, reviewers, repeated, type, edited }) {
  const who = loginOf(item);
  if (item.state === 'DISMISSED') return [false, 'Review dismissed'];
  if (who === login) return [false, 'Your own action'];
  if (repeated && item.state !== 'CHANGES_REQUESTED') return [false, 'Repeated bot comment'];
  const mentioned = (String(item.body || '').match(/@[a-z0-9-]+/gi) || []).some(name => name.toLowerCase() === `@${login}`);
  // Bots keep a status in a comment and write it anew after each push. That is news for nobody.
  if (isBot(item) && item.state !== 'CHANGES_REQUESTED' && (edited || type === 'comment' && !mentioned)) return [false, 'Status of a bot'];
  if (mentioned) return [true, 'You were mentioned'];
  if (!own && !watched) return [false, 'Discussion on someone else’s PR'];
  const reviewer = role.has(item.author_association) || reviewers.has(who);
  if (reviewer) {
    if (item.state === 'CHANGES_REQUESTED') return [true, 'Reviewer requested changes'];
    if (ask.test(item.body || '')) return [true, 'Maintainer or reviewer asked a question'];
  }
  if (!isBot(item)) {
    if (own && item.state === 'APPROVED') return [true, 'PR approved'];
    if (reviewer && (String(item.body || '').trim() || watched && item.state === 'APPROVED')) return [true, 'Maintainer or reviewer commented'];
  }
  return [false, 'No question or change request for you'];
}

const TRUSTED = 60 * 60 * 1000;
const hash = value => createHash('sha256').update(value).digest('hex');
const date = (...values) => values.map(value => typeof value === 'string' ? Date.parse(value) : NaN).find(Number.isFinite);
const closeTime = row => date(row.closed_at, row.merged_at);
const commentTime = row => date(row.updated_at, row.submitted_at, row.created_at);

async function pulls(repos, mine, before, request, look = Date.now(), watch = [], skip = []) {
  const stamp = at => ({ time: at ?? look, timeSource: at == null ? 'look' : 'github' });
  const when = at => `${new Date(at ?? look).toISOString()} (${at == null ? 'look time' : 'GitHub'})`;
  const previous = before.pulls || {}, after = {}, events = [], skipped = [], errors = [];
  const keep = included(skip);
  const explicit = new Set(watch.filter(keep)), keys = new Set(explicit);
  const since = before.pullSince;
  const open = [...new Set([...explicit, ...Object.keys(previous).filter(keep)])].filter(key => !previous[key]?.closed);
  const { marked, get } = await glance({ keys: open, repos, mine, since }, request);
  const login = String((await get('user')).login || '').toLowerCase();
  if (!/^[a-z0-9-]{1,39}$/.test(login)) throw Object.assign(Error('Sign in to GitHub.'), { code: 'GH_LOGIN' });
  const newClosing = (row, old) => !old || old.closed && closeTime(row) > old.closedAt;
  let retryNew = false;
  async function pages(route, query, select = x => x, stop = () => false, forPR = false) {
    const all = [];
    for (let page = 1; page <= 10; page++) {
      const rows = select(await get(`${route}?${query}&page=${page}`));
      all.push(...rows);
      if (rows.length < 100 || stop(rows.at(-1))) return all;
    }
    if (forPR) throw Object.assign(Error('PR list reached the page limit.'), { code: 'PR_PAGE_LIMIT' });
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
    if (since != null) {
      const older = row => date(row.updated_at) < since;
      if (mine) {
        const day = new Date(since).toISOString().slice(0, 10);
        for (const row of await pages('search/issues', `q=is%3Apr%20is%3Aclosed%20author%3A${login}%20updated%3A%3E%3D${day}&sort=updated&order=desc&per_page=100`, x => x.items, older)) {
          const repo = /^https:\/\/api\.github\.com\/repos\/([^?#]+)$/.exec(row.repository_url)?.[1];
          if (repo && !older(row) && newClosing(row, previous[`${repo.toLowerCase()}#${row.number}`])) list(repo, [row]);
        }
      } else for (const repo of repos) {
        const rows = await pages(`repos/${repo}/pulls`, 'state=closed&sort=updated&direction=desc&per_page=100', undefined, older);
        list(repo, rows.filter(row => !older(row) && newClosing(row, previous[`${repo.toLowerCase()}#${row.number}`])));
      }
    }
  } catch (err) {
    if (err.code === 'STOPPED') throw err;
    if (!explicit.size) return { after: before, errors: [{ code: err.code }], events, skipped };
    errors.push({ code: err.code });
    retryNew = true;
  }
  for (const [key, old] of Object.entries(previous)) {
    if (!keep(key)) { after[key] = { reset: true, closed: previous[key]?.closed }; continue; }
    if (old.closed) after[key] = old;
    if (!old.closed && (mine ? old.own || old.retry != null : repos.includes(key.split('#')[0]))) keys.add(key);
  }
  for (const key of keys) {
    if (!keep(key)) { after[key] = { reset: true, closed: previous[key]?.closed }; continue; }
    const [repo, raw] = key.split('#'), number = Number(raw);
    if (!validRepo.test(repo) || !validNumber(number)) continue;
    const watched = explicit.has(key);
    const base = `repos/${repo}/pulls/${number}`, old = previous[key], skippedBefore = skipped.length;
    const { mark, mergeable, checks: outcomes } = marked[key] || {};
    // Only after two reads with the same mark, and for an hour at most: GitHub's answers can lag behind each other.
    const age = look - old?.sure;
    if (mark && old?.mark === mark && age >= 0 && age < TRUSTED && (!mine || old.own || watched)) { after[key] = old; continue; }
    const readPages = (route, query) => pages(route, query, undefined, undefined, true);
    try {
      const first = await get(base);
      if (!validSha(first.head?.sha)) throw Error('Missing head commit.');
      const sha = first.head.sha, own = loginOf(first) === login;
      if (mine && !own && !watched) continue;
      const closed = first.state === 'closed', merged = !!(first.merged || first.merged_at);
      const closedAt = closeTime(first);
      const closedTime = date(merged ? first.merged_at : first.closed_at);
      const justClosed = closed && (!old?.closed || newClosing(first, old));
      if (closed && !justClosed) continue;
      const openedAt = date(first.created_at);
      const author = text(loginOf(first), 50);
      const url = `https://github.com/${repo}/pull/${number}`;
      const note = (kind, reason, details, at) => ({ kind, repo, title: text(details, 160), reason, url, ...stamp(at) });
      const lifecycle = `#${number} ${text(first.title, 90)} (by ${author || 'unknown'})`;
      const newPR = !watched && !old?.reset && openedAt >= since;
      const opened = closed && !old?.seen && newPR;
      const firstSight = !old?.seen;
      // Without what was there before, only what came after this moment is news: the first look that failed, or the closing.
      const heard = old?.retry ?? (old?.reset ? undefined : old?.closedAt + 1);   // + 1: a comment sent with the closing is old
      const fresh = at => !firstSight || newPR || heard != null && at != null && at >= heard;
      const closedReason = merged ? 'PR merged' : 'PR closed';
      const historical = !(fresh(closedAt) || old?.closed && !old.reset) || (closedAt < since && (!old || old.closed && !watched));   // one that was open at the last look is news, however late it is read
      const told = closed && !historical && (own ? merged || !!old && !old.closed : watched && !!old);
      // Only the issue of a pull request names who closed it without a merge.
      const closer = !told ? '' : loginOf({ user: merged ? first.merged_by : (await get(`repos/${repo}/issues/${number}`)).closed_by });
      const closeWake = told && closer !== login;   // what the person did is no news to them
      if (closed && (!old || old.closed) && (historical || !closeWake)) {
        after[key] = { ...old, own, sha, closed, closedAt };
        if (!historical) {
          if (opened) skipped.push(note('PR activity', 'PR opened', lifecycle, openedAt));
          skipped.push(note('PR activity', closedReason, lifecycle, closedTime));
        }
        continue;
      }
      const commit = `repos/${repo}/commits/${sha}`;
      const [discussion, inline, reviews, checks, status] = await Promise.all([
        readPages(`repos/${repo}/issues/${number}/comments`, 'per_page=100&sort=created&direction=desc'),
        readPages(`${base}/comments`, 'per_page=100&sort=created&direction=desc'), readPages(`${base}/reviews`, 'per_page=100'),
        get(`${commit}/check-runs?per_page=100&filter=latest`), get(`${commit}/status?per_page=100`),
      ]);
      const people = new Set([...reviews, ...(first.requested_reviewers || []).map(user => ({ user }))].map(loginOf).filter(Boolean));
      const reasons = [], causes = [], records = [...discussion.map(x => ['comment', x]), ...inline.map(x => ['inline', x]), ...reviews.map(x => ['review', x])];
      const conflict = first.mergeable === false;
      const state = after[key] = { own, sha, closed, closedAt: closed ? closedAt : undefined, conflict: conflict || (first.mergeable == null && old?.conflict), seen: {}, lines: {}, bots: [...(old?.bots || [])] };
      const item = (reason, details, wake, at, login) => {
        if (!fresh(at)) return;
        if (wake) reasons.push({ reason, at, login });
        else skipped.push(note('Skipped', reason, details, at));
      };
      const decisive = new Map();
      for (const row of reviews) if (['CHANGES_REQUESTED', 'APPROVED', 'DISMISSED'].includes(row.state)) decisive.set(loginOf(row), row.id);
      for (const [type, row] of records.reverse()) {
        const id = `${type}:${row.id}`, body = hash(String(row.body || '')), value = `${body}:${hash(String(row.state || ''))}`;
        const prior = old?.seen?.[id], edited = prior && prior.split(':')[0] !== body;
        const at = commentTime(row);
        state.seen[id] = value;
        state.lines[id] = marks(row.body);
        if (prior === value || prior && !prior.includes(':') && prior === hash(`${row.updated_at || ''} ${row.state || ''} ${row.body || ''}`)) continue;
        if (type === 'review' && row.state === 'CHANGES_REQUESTED' && decisive.get(loginOf(row)) !== row.id) continue;
        const bot = isBot(row);
        const fingerprint = hash(`${loginOf(row)}:${String(row.body || '').toLowerCase()}`);
        const repeated = bot && state.bots.includes(fingerprint);
        if (bot && !repeated) state.bots = [...state.bots.slice(-49), fingerprint];
        const [wake, reason] = classify(row, { login, own, watched, reviewers: people, repeated, type, edited });
        if (!fresh(at)) continue;
        if (wake) causes.push(`${when(at)} ${type} ${text(row.id, 24)} - ${text(loginOf(row), 50)} / ${text(row.author_association || 'unknown', 30)}: ${text(row.body, 700)}`);
        item(edited ? `${type === 'inline' ? 'comment' : type} edited: ${reason}` : reason, `#${number} ${loginOf(row)}: ${text(words(row.body, edited && old.lines?.[id]), 120)}`, wake, at, loginOf(row));
      }
      state.checks = {};
      const reported = [...(checks.check_runs || []).map(c => ({ key: `check:${c.app?.slug}:${c.name}`, name: c.name, at: date(c.completed_at, c.started_at), state: c.status === 'completed' ? c.conclusion : 'pending' })),
        ...(status.statuses || []).map(c => ({ key: `status:${c.context}`, name: c.context, at: date(c.updated_at, c.created_at), state: c.state }))];
      const bad = list => JSON.stringify([...new Set(list.filter(x => failed.has(x.state)).map(x => `${x.name}\n${x.state}`))].sort());
      if (mark && first.mergeable != null && first.mergeable === mergeable && bad(outcomes) === bad(reported)) Object.assign(state, { mark, sure: old?.mark === mark ? look : undefined });
      const runs = [...new Map(reported.reverse().map(check => [check.key, check])).values()];
      for (const check of runs) {
        state.checks[check.key] = check.state;
        if (old?.sha === sha && old?.checks?.[check.key] === check.state) continue;
        if (failed.has(check.state)) item('A check failed on the newest commit', check.name, own, check.at);
        if (check.state === 'pending') item('Check is still running', check.name, false, check.at);
      }
      if (conflict && !old?.conflict) item('Merge conflict', first.title, own);
      if (opened) skipped.push(note('PR activity', 'PR opened', lifecycle, openedAt));
      if (justClosed) {
        if (closeWake) item(closedReason, lifecycle, true, closedAt, closer);
        else if (!historical) skipped.push(note('PR activity', closedReason, lifecycle, closedTime));
      }
      if (old && old.sha !== sha && !reasons.length) item(loginOf(first.head) === login ? 'Your own action' : 'New head without an item that needs you', first.title, false);
      if (!reasons.length) continue;
      const commits = old?.sha !== sha ? await get(`${base}/commits?per_page=100`) : [];
      const files = await get(`${base}/files?per_page=100`);
      const still = await get(base);
      if (still.head?.sha !== sha) throw Object.assign(Error('PR changed during the look.'), { code: 'PR_CHANGED' });
      const index = commits.findIndex(c => c.sha === old?.sha);
      const notes = commits.slice(index + 1).slice(-30).map(c => `${text(c.sha, 12)} ${text(c.commit?.message, 240)}`);
      const diff = files.map(f => `\n--- ${text(f.filename, 300)} (${text(f.status, 30)})\n${redact(String(f.patch || '(patch unavailable)'))}`).join('').slice(0, 40000);
      const turn = reasons.some(r => /review|mention|conflict|failed/i.test(r.reason)) && !closed ? login : closed ? 'none (closed)' : 'not known';
      const dossier = [
        `# PR ${repo}#${number}: ${text(first.title, 240)}`, `State: ${merged ? 'merged' : text(first.state, 20)}; whose turn (inferred): ${turn}`,
        `Head: ${sha}`, `Reasons: ${[...new Set(reasons.map(r => `${when(r.at)} ${r.reason}`))].join('; ')}`, '## Checks on this head',
        ...runs.map(c => `${when(c.at)} ${text(c.name, 160)}: ${text(c.state, 40)}`), '## Review and discussion (author / role)',
        ...records.slice(-40).map(([, c]) => `${when(commentTime(c))} ${text(loginOf(c), 50)} / ${text(c.author_association || 'unknown', 30)}: ${text(c.body, 700)}`),
        '## New commits (bounded)', ...notes, '## Diff (bounded; GitHub may omit patches)', diff,
      ].join('\n');
      const times = reasons.map(r => r.at).filter(Number.isFinite);
      const event = { ...note('PR needs attention', [...new Set(reasons.map(r => r.reason))].join('; '), lifecycle, times.length ? Math.max(...times) : undefined), dossier };
      event.pr = { reason: event.reason, login: reasons.find(r => r.login)?.login || loginOf(first), time: event.time };
      if (!/^[A-Za-z0-9-]{1,39}(?:\[bot\])?$/.test(event.pr.login)) delete event.pr.login;
      if (!causes.length) events.push(event);
      for (let i = 0; i < causes.length; i += 100) events.push({ ...event, dossier: `${dossier}\n\n## Records that triggered this job\n${causes.slice(i, i + 100).join('\n')}` });
    } catch (err) {
      if (err.code === 'STOPPED') throw err;
      after[key] = old && (old.seen || old.retry != null || old.closed && !old.reset) ? old : { ...old, retry: watched || old ? look : since ?? look };
      skipped.length = skippedBefore;
      if (err.code !== 'PR_CHANGED') errors.push({ code: err.code, repo, ...(watched && { pr: key }) });
      if (!watched && !old && err.code !== 'PR_PAGE_LIMIT') retryNew = true;
    }
  }
  const closed = Object.keys(after).filter(key => after[key].closed).reverse();
  closed.sort((a, b) => (after[b].closedAt ?? 0) - (after[a].closedAt ?? 0));
  const pullSince = retryNew ? (since ?? look) : since == null ? look : Math.max(since, look - 600000);   // never before the first look
  for (const key of closed.filter(key => !explicit.has(key)).slice(200)) if ((after[key].closedAt ?? 0) < pullSince) delete after[key];
  return { after: { ...before, pulls: !before.pulls && retryNew && !Object.keys(after).length ? undefined : after, pullSince }, events, skipped, errors };
}

// Why a pull request can need the person, in our own words. Only these go into a chat that may have every tool.
const REASONS = new Set(['You were mentioned', 'Reviewer requested changes', 'Maintainer or reviewer asked a question', 'A check failed on the newest commit', 'Merge conflict', 'PR merged', 'PR closed', ...plain]);
const ours = reason => String(reason).split('; ').filter(part => REASONS.has(part.replace(/^(?:comment|review) edited: /, ''))).join('; ');

module.exports = { pulls, classify, ours, watchKeys };
