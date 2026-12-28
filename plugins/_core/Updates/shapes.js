// The shape of everything that comes in from outside: GitHub's answers and the files the updater wrote itself.
// A shape is a function that says whether a value fits. swap.js carries this file along, so it needs no other.
const plain = v => !!v && typeof v === 'object' && !Array.isArray(v);
const text = v => typeof v === 'string';
const flag = v => typeof v === 'boolean';
const count = v => Number.isInteger(v) && v >= 0;
const like = pattern => v => text(v) && pattern.test(v);
const maybe = shape => v => v === undefined || v === null || shape(v);
const list = shape => v => Array.isArray(v) && v.every(shape);
const map = shape => v => plain(v) && Object.values(v).every(shape);
const object = fields => v => plain(v) && Object.entries(fields).every(([k, shape]) => shape(v[k]));

// A path that means the same file on every PC, inside the folder it is put behind.
function safe(p) {
  return text(p) && p.length < 180 && p.split('/').every(s => s && !/[<>:"\\|?*\x00-\x1f]|[. ]$|~\d/.test(s) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s));
}
const sha = like(/^[0-9a-f]{40}$/), folder = v => safe(v) && !v.includes('/');
const target = v => safe(v) && /^((tools|hook|plugins)\/|door\.js$)/.test(v);   // a file of Venclave's, under its folder

const STATE = {
  known: map(list(text)), learned: list(text), had: list(text), fresh: map(text), listKept: map(text), releaseKept: map(text), version: text, tried: maybe(text), checked: count,
  releases: object({ etag: maybe(text), tags: maybe(list(text)) }), main: object({ etag: maybe(text), sha: maybe(sha) }),
  latest: maybe(object({ tag: text, commit: sha, stub: maybe(sha), files: list(object({ to: target, from: text, sha, size: count })) })),
  waiting: map(object({ name: folder, tree: sha, description: text })),
};

const SHAPES = {
  releases: { what: 'GitHub\'s list of releases', fits: list(object({ tag_name: text, draft: maybe(flag), prerelease: maybe(flag) })) },
  commit: { what: 'GitHub\'s commit', fits: sha },
  tree: { what: 'GitHub\'s list of files', fits: object({ truncated: v => v === false, tree: list(object({ path: text, mode: text, type: text, sha })) }) },
  journal: { what: 'the unfinished update', fits: object({ root: text, backup: text, steps: list(object({ to: target, put: maybe(flag), had: maybe(flag) })) }) },
  state: { what: 'state.json', fits: object(STATE) },
};

function check(name, value) {
  const { what, fits } = SHAPES[name];
  if (!fits(value)) throw new Error(what + ' does not have the expected shape');
  return value;
}

// The parts of a state that fit.
const fitting = v => Object.fromEntries(Object.entries(STATE).filter(([k, shape]) => plain(v) && k in v && shape(v[k])).map(([k]) => [k, v[k]]));

module.exports = { safe, check, fitting, read: (name, json) => check(name, JSON.parse(json)) };
