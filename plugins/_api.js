// Shared plugin API. Plugin folders re-export this shape from index.js.
function definePlugin(def) {
  if (!def || typeof def !== 'object') throw new Error('plugin definition must be an object');
  if (typeof def.name !== 'string' || !def.name) throw new Error('plugin needs a name');
  return def;
}
module.exports = { definePlugin };
