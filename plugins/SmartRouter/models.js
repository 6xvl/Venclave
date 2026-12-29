// Recognize capability families, not releases. Unknown families fall back to the provider's main model.
const tiers = /(?:^|[- .])(luna|haiku|sol|sonnet|astra|opus)(?:$|[- .])/i;
const rank = model => {
  const family = tiers.exec(model)?.[1].toLowerCase();
  return ({ luna: 1, haiku: 1, sol: 2, sonnet: 2, astra: 3, opus: 3 })[family] ?? 0;
};
const version = model => model.match(/\d+(?:[.-]\d+)*/)?.[0] ?? '';
function selectModel(source, tier) {
  const offered = (Array.isArray(source?.models) ? source.models : []).filter(m => typeof m === 'string' && m);
  const main = source?.model || offered[0];
  const ranked = offered.filter(rank).sort((a, b) => rank(b) - rank(a) || version(b).localeCompare(version(a), 'en', { numeric: true }));
  if (tier === 'strong') return ranked[0] || main;
  return ranked.find(m => rank(m) === (tier === 'light' ? 1 : 2)) || main;
}
module.exports = { selectModel };
