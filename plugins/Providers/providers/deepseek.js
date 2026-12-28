// DeepSeek speaks Claude's own format, so an address and a key are all it takes. It is asked for its models and their version;
// these here are for when it can't be reached.
module.exports = {
  name: 'DeepSeek',
  url: 'https://api.deepseek.com/anthropic/v1/messages',
  list: 'https://api.deepseek.com/models',
  key: 'DEEPSEEK_API_KEY',
  keys: 'https://platform.deepseek.com/api_keys',   // where it gives them, for the Providers tab
  models: { 'deepseek-flash': 'DeepSeek V4.1 Flash', 'deepseek-v4-pro': 'DeepSeek V4 Pro' },
  rooms: { 'deepseek-flash': 1048576, 'deepseek-v4-pro': 1048576 },
  main: 'deepseek-flash',
  small: 'deepseek-flash',
};
