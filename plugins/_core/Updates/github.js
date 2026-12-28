// Asks GitHub, and nobody else, without a login and without a word about the user.
const { readTree, numbers, newer, BIGGEST } = require('./rules');
const shapes = require('./shapes');
const hash = require('./hash');
const API = 'https://api.github.com/repos/6xvl/Venclave', RAW = 'https://raw.githubusercontent.com/6xvl/Venclave';

async function get(url, { signal, max, etag, accept = 'application/vnd.github+json' }) {
  const headers = { 'User-Agent': 'Venclave', Accept: accept };
  if (etag) headers['If-None-Match'] = etag;
  const r = await fetch(url, { headers, redirect: 'error', credentials: 'omit', signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) });
  if (r.status === 304 && etag) return null;
  if (r.status !== 200) { if (r.body) r.body.cancel().catch(() => {}); throw new Error('GitHub answered ' + r.status); }
  const parts = [];
  let size = 0;
  for await (const part of r.body) {   // leaving the loop ends the download
    if ((size += part.length) > max) throw new Error('GitHub sent more than it said');
    parts.push(part);
  }
  return { data: Buffer.concat(parts), etag: r.headers.get('etag') };
}

// Newest first. null: nothing new since etag.
async function releases(signal, etag) {
  const r = await get(API + '/releases?per_page=30', { signal, etag, max: 4 << 20 });
  if (!r) return null;
  const list = shapes.read('releases', r.data).filter(x => !x.draft && !x.prerelease && numbers(x.tag_name)).map(x => x.tag_name);
  return { etag: r.etag, tags: list.sort((a, b) => newer(a, b) ? -1 : 1) };
}
async function commit(signal, name, etag) {
  const r = await get(`${API}/commits/${name}`, { signal, etag, max: 1000, accept: 'application/vnd.github.sha' });
  if (!r) return null;
  return { sha: shapes.check('commit', r.data.toString().trim()), etag: r.etag };
}
async function tree(signal, of) {
  return readTree(shapes.read('tree', (await get(`${API}/git/trees/${of}?recursive=1`, { signal, max: BIGGEST })).data));
}
async function file(signal, sha, f) {
  const { data } = await get(`${RAW}/${sha}/${f.from.split('/').map(encodeURIComponent).join('/')}`, { signal, max: f.size, accept: '*/*' });
  if (data.length !== f.size || hash(data).sha !== f.sha) throw new Error('a file did not arrive as GitHub has it: ' + f.from);
  return data;
}

module.exports = { releases, commit, tree, file, page: tag => `https://github.com/6xvl/Venclave/releases/tag/${tag}` };
