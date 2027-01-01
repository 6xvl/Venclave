const assert = require('node:assert/strict');
const app = name => require('../plugins/_core/Claude/App/' + name);
const logs = [], ctx = { log: line => logs.push(line) };
async function missing() {
  const sleep = app('sleep');
  for (const part of [sleep.timer, sleep.cards]) assert.equal(part.check(ctx, sleep.find({}, part)), null);
  assert.equal(app('account').account({}, ctx), undefined);
  assert.equal(app('bots').find({}, ctx), undefined);
  const files = app('upload').finder({}, undefined, ctx);
  assert.equal(await files.make(), undefined);
  assert.equal(await files.allowed('org'), false);
  assert.equal(await app('usage').planReader({}, undefined, ctx)(), null);
  assert.equal(await app('naming').titleModule({}, undefined, ctx), null);
  assert.equal(app('naming').inChat({}, ctx), false);
  assert.equal(app('transcripts').supported({}, ctx), false);
  app('openchat')(() => ({}), ctx)({}, 'no chat');
  await assert.rejects(app('telemetry').find({}), /not found/);
  app('telemetry').telemetry.check(ctx);
}
(async () => {
  await missing();
  await missing();
  assert.equal(logs.length, 11);
  assert.equal(new Set(logs).size, logs.length);
  console.log('app points ok');
})();
