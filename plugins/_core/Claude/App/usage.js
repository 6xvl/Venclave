const { loadedModule, unloadedModule } = require('./app-modules');
const readsPlan = api => typeof api?.readPlanUsage === 'function' && typeof api.readGatewayUsage !== 'function';
function planReader(modules, load = require('./modules').load, ctx) {
  const written = text => text.includes(usage.texts[0]) && !text.includes('exports.readGatewayUsage=');
  let search;   // one at a time, also when it takes longer than an answer may
  return async () => usage.check(ctx, loadedModule(modules, readsPlan) ?? await (search ??= unloadedModule(modules, load, readsPlan, written).finally(() => { search = null; })));
}
const usage = require('./point')('plan usage', 'Claude limits', ['exports.readPlanUsage=']);
module.exports = { planReader, usage };
