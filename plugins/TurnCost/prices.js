'use strict';

// platform.claude.com/docs/en/about-claude/pricing, 2026-12-28.
const rates = new Map([
  ['fable-5-2', [8, 10, 16, .20, 40]],
  ['fable-5-1', [10, 12.5, 20, .25, 50]],
  ['fable-5', [10, 12.5, 20, 1, 50]],
  ...['opus-5-6', 'opus-5-5'].map(id => [id, [4, 5, 8, .20, 20]]),
  ...['opus-5', 'opus-4-8', 'opus-4-7', 'opus-4-6', 'opus-4-5'].map(id => [id, [5, 6.25, 10, .50, 25]]),
  ...['sonnet-5-6', 'sonnet-5-5'].map(id => [id, [2, 2.5, 4, .10, 10]]),
  ['sonnet-5', [2, 2.5, 4, .20, 10]],
  ['sonnet-4-6', [3, 3.75, 6, .30, 15]],
  ['haiku-5-5', [.10, .125, .20, .01, .50, [100000, [.50, .625, 1, .05, 2.50]]]],
  ['haiku-4-5', [1, 1.25, 2, .10, 5]],
]);
// LiteLLM model_prices_and_context_window.json, 2026-12-28.
const codex = new Map([
  ...['gpt-6.3-astra', 'gpt-6.2-astra'].map(id => [id, tier(8, .40, 10, 40, 16, .80, 20, 60)]),
  ...['gpt-6.2-sol', 'gpt-6.1-sol'].map(id => [id, tier(2, .10, 2.50, 10, 4, .20, 5, 15)]),
  ['gpt-6.1-terra', tier(1, .05, 1.25, 5, 2, .10, 2.50, 7.50)],
  ['gpt-6-astra', tier(10, 1, 12.50, 50, 20, 2, 25, 75)],
  ['gpt-6-sol', tier(2, .20, 2.50, 10, 4, .40, 5, 15)],
  ['gpt-6-luna', tier(.10, .01, .125, .50, .20, .02, .25, .75)],
  ['gpt-5.6-luna', tier(.20, .02, .25, 1.20, .40, .04, .50, 1.80)],
]);
const deepseek = new Map([
  ['deepseek-flash', [.30, 0, 0, .006, 1.20]],
  ['deepseek-v4-pro', [1.32, 0, 0, .044, 3.96]],
]);
function tier(input, read, write, output, highInput, highRead, highWrite, highOutput) {
  return [input, write, write, read, output, [272000, [highInput, highWrite, highWrite, highRead, highOutput]]];
}
const fast = new Set(['fable-5-2', 'opus-5-6', 'opus-5-5', 'opus-5']);
const count = n => Number.isSafeInteger(n) && n > 0 ? n : 0;

function price({ id = '', model = '', usage: u = {} }) {
  const key = model.replace(/^claude-/, '').replace(/-\d{8}$/, '');
  const cache = u.cache_creation;
  const quantities = [count(u.input_tokens), count(cache?.ephemeral_5m_input_tokens ?? u.cache_creation_input_tokens),
    count(cache?.ephemeral_1h_input_tokens), count(u.cache_read_input_tokens), count(u.output_tokens)];
  const tokens = quantities.reduce((a, b) => a + b);
  const provider = /^msg_ven_(codex|deepseek)_/.exec(id)?.[1] ||
    (codex.has(key) ? 'codex' : deepseek.has(key) ? 'deepseek' : 'claude');
  let rate = ({ codex, deepseek, claude: rates })[provider].get(key);
  if (!rate) return { tokens, dollars: null };
  const step = rate[5];
  if (step && tokens - quantities[4] > step[0]) rate = step[1];
  const multiplier = provider !== 'claude' ? 1 : (u.speed === 'fast' && fast.has(key) ? 2 : 1) *
    (u.inference_geo === 'us' && !key.endsWith('-4-5') ? 1.1 : 1);
  const [input, short, long, read, output] = quantities.map((n, i) => n * rate[i] * multiplier / 1e6);
  const search = provider === 'claude' ? count(u.server_tool_use?.web_search_requests) * .01 : 0;
  return { tokens, provider, dollars: input + short + long + read + output + search, input, write: short + long, read, output, search };
}

module.exports = { price };
