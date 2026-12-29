const assert = require('node:assert/strict');
module.exports = function fake(answer, before = () => {}) {
  const owner = { snapshot: () => ({ stillHolds: () => true, account: undefined, accountUuid: undefined }) };
  const spawn = { s(options) { return options.spawnClaudeCodeProcess || options; } };
  const ledger = { r(context, result) { if (!context.origin) throw Error(); return result.usage; } };
  // As in the app: `children` is empty, and a helper can stand behind a getter.
  const behind = { get helper() { return owner.snapshot; } };
  const modules = { 'app/index.chunk-a.js': { children: [], exports: behind }, 'app/index.chunk-b.js': { children: [], exports: spawn }, 'app/index.chunk-c.js': { children: [], exports: ledger },
    'app/index.chunk-d.js': { children: [], exports: {
    async query(o) {
      const options = { cwd: o.cwd, persistSession: false, settingSources: [], canUseTool: o.canUseTool, env: {}, tools: o.tools };
      if (!o.owner.stillHolds()) return;
      before(); spawn.s(options);
      assert.equal(options.env.VENCLAVE_BOT, '1');
      assert.equal(options.persistSession, false);
      const prompt = await o.prompt();
      if (!prompt) return { ok: false, reason: 'cancelled' };
      const text = await answer(options, prompt, o.signal);
      ledger.r({ origin: o.tag, surface: 'code' }, { usage: { input_tokens: 32, output_tokens: 9 } });
      return { ok: true, text };
    },
  } } };
  return { modules, app: () => ({ managerOAuthAccount() {}, startSession() { assert.fail(); } }) };
};
