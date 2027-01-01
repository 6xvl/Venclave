const { asked } = require('./marks');

function repositories(repos) {
  const names = typeof repos === 'string' ? repos.split(',') : repos;
  const list = names.map(name => name.trim().toLowerCase()).filter(Boolean);
  if (list.some(name => !/^[a-z0-9]+(?:-[a-z0-9]+)*\/(?!\.{1,2}$)[a-z0-9_.-]+$/.test(name))) {
    throw Object.assign(new Error('Use owner/name for each GitHub repository.'), { code: 'BAD_NAME' });
  }
  return [...new Set(list)];
}

function title(value) {
  return String(value ?? '').replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 80);
}

async function check(repos, before = {}, get, keep = () => true) {
  const names = repositories(repos);
  const after = { ...before }, events = [], errors = [];
  if (!names.length) return { events, after };
  let login = before.login;
  if (!login) {
    login = (await get('user')).login;
    if (!login) throw new Error('GitHub did not return a login.');
    after.login = login;
  }
  after.repos = { ...before.repos };
  for (const repo of names) {
    const base = `repos/${repo}`;
    try {
      const info = await get(base);
      if (!info.default_branch) throw new Error('GitHub did not return the default branch.');
      const issues = await get(`${base}/issues?state=open&sort=created&per_page=100`);
      // A repository can have its Actions off, and its issues still count.
      const runs = await get(`${base}/actions/runs?per_page=10&branch=${encodeURIComponent(info.default_branch)}`).then(r => r.workflow_runs, err => {
        if (err.code === 'STOPPED') throw err;
        errors.push({ repo, what: err.message, code: err.code });
      });
      // Numbers only go up, so an old issue that comes back into the list is not taken for a new one.
      const previous = before.repos?.[repo], found = [];
      const tell = (kind, name, url) => found.push({ kind, repo: info.name || repo.split('/')[1], title: title(name), url });
      const failed = (runs || []).filter(run => run.conclusion === 'failure').map(run => ({ ...run, key: `${run.id}:${run.run_attempt ?? 1}` }));
      if (previous) {
        for (const item of issues) {
          if ((!item.pull_request || keep(`${repo}#${item.number}`)) && item.number > previous.last && item.user?.login?.toLowerCase() !== login.toLowerCase()) tell(item.pull_request ? 'New PR' : 'New issue', `#${item.number} ${item.title}`, item.html_url);
        }
        for (const run of previous.failed ? failed : []) if (!previous.failed.includes(run.key)) tell('Failed run', `${run.name} #${run.run_number ?? run.id}: ${run.display_title || ''}`, run.html_url);
      }
      after.repos[repo] = { last: Math.max(previous?.last || 0, ...issues.map(item => item.number)), failed: runs ? failed.map(run => run.key) : previous?.failed };
      events.push(...found);
    } catch (err) {
      if (err.code === 'STOPPED') throw err;
      errors.push({ repo, what: err.message, code: err.code });
    }
  }
  return errors.length ? { events, after, errors } : { events, after };
}

function endpointOK(endpoint) {
  if (endpoint.startsWith('look?')) return !!asked(endpoint);
  const project = '[a-z0-9]+(?:-[a-z0-9]+)*/(?!\\.{1,2}(?:/|$))[a-z0-9_.-]+';
  const root = new RegExp(`^repos/${project}$`, 'i');
  if (endpoint === 'user' || endpoint === 'user/repos?affiliation=owner&sort=pushed&per_page=6' || root.test(endpoint)) return true;
  if (/^search\/issues\?q=is%3Apr%20is%3Aopen%20author%3A[a-z0-9-]{1,39}&per_page=100&page=(?:[1-9]|10)$/.test(endpoint)) return true;
  if (/^search\/issues\?q=is%3Apr%20is%3Aclosed%20author%3A[a-z0-9-]{1,39}%20updated%3A%3E%3D\d{4}-\d{2}-\d{2}&sort=updated&order=desc&per_page=100&page=(?:[1-9]|10)$/.test(endpoint)) return true;
  const q = endpoint.indexOf('?');
  const base = q < 0 ? endpoint : endpoint.slice(0, q), query = q < 0 ? '' : endpoint.slice(q + 1);
  if (!base.startsWith('repos/')) return false;
  const repo = base.split('/').slice(0, 3).join('/');
  if (!root.test(repo)) return false;
  const tail = base.slice(repo.length);
  if (tail === '/issues') return query === 'state=open&sort=created&per_page=100';
  if (tail === '/actions/runs') return /^per_page=10&branch=[a-z0-9_.!~*'%()-]+$/i.test(query);
  if (tail === '/pulls') return /^state=(?:open|closed&sort=updated&direction=desc)&per_page=100&page=(?:[1-9]|10)$/.test(query);
  if (/^\/(?:pulls|issues)\/[1-9]\d*$/.test(tail)) return !query;
  if (/^\/pulls\/[1-9]\d*\/reviews$/.test(tail)) return /^per_page=100&page=(?:[1-9]|10)$/.test(query);
  if (/^\/pulls\/[1-9]\d*\/(commits|files)$/.test(tail) || /^\/commits\/[a-f0-9]{40}\/status$/i.test(tail)) return query === 'per_page=100';
  if (/^\/(pulls|issues)\/[1-9]\d*\/comments$/.test(tail)) return  /^per_page=100&sort=created&direction=desc&page=(?:[1-9]|10)$/.test(query);
  if (/^\/commits\/[a-f0-9]{40}\/check-runs$/i.test(tail)) return query === 'per_page=100&filter=latest';
  return false;
}

module.exports = { endpointOK, check, repositories };
