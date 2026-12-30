const { repositories } = require('./github');

const included = (skip = []) => key => !skip.includes(key) && !skip.includes(key.split('#')[0]);
// What a bot can watch. `items` are the ones it follows now, `looks` says whether there is anything to look at (by default when
// there are items), and `discover` whether it finds new ones by itself.
const kinds = [
  { field: 'projects', one: 'project', many: 'projects', items: b => b.mine ? [] : b.projects || [], single: key => key.split('/')[1] },
  { field: 'watch', one: 'pull request', many: 'pull requests', unknown: 'your pull requests', items: (b, state) => [
    ...(b.watch || []).filter(key => !state.pulls?.[key]?.closed),
    ...ownPulls(b, state),
  ], discover: b => b.mine, looks: (b, keep) => b.mine || (b.watch || []).some(keep), unknownWhen: (b, state, keep) => b.mine && !ownPulls(b, state).some(keep) },
];

function ownPulls(bot, state) {
  return bot.mine ? Object.keys(state.pulls || {}).filter(key => state.pulls[key].own && !state.pulls[key].closed && !state.pulls[key].reset) : [];
}

function followed(bot, state) {
  const keep = included(bot.skip);
  return kinds.map(({ field, one, many, items, single, discover, looks, unknown, unknownWhen }) => {
    const keys = [...new Set(items(bot, state))].filter(keep);
    const count = keys.length, waiting = unknownWhen?.(bot, state, keep);
    return { field, keys, count, one, many, discover: !!discover?.(bot), looks: looks ? !!looks(bot, keep) : count > 0, ...(count === 1 && single && { name: single(keys[0]) }), ...(waiting && { unknown }) };
  });
}

function keyList(values, allowRepo = false) {
  const limit = allowRepo ? 50 : 20;
  if (!Array.isArray(values) || values.length > limit) throw Error(`Supply up to ${limit} ${allowRepo ? 'exclusions' : 'pull requests'}.`);
  return [...new Set(values.map(value => {
    if (typeof value !== 'string') throw Error('Use a GitHub project or pull request.');
    const key = value.trim().toLowerCase().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, '').replace(/\/pull\/([1-9]\d*)$/, '#$1');
    const [repo, number, extra] = key.split('#');
    if (!repo || repo.trim() !== repo || !repositories([repo]).length || extra !== undefined || (number === undefined ? !allowRepo : !/^[1-9]\d*$/.test(number) || !Number.isSafeInteger(+number))) throw Error('Use owner/name or owner/name#number.');
    return key;
  }))];
}

const describes = ({ count, one, many, name, unknown }) => [name || (count ? `${count} ${count === 1 ? one : many}` : ''), unknown].filter(Boolean).join(', ');
const hasWatches = rows => rows.some(row => row.looks);
module.exports = { kinds, followed, ownPulls, included, keyList, describes, hasWatches };
