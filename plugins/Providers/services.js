// The services the Providers tab knows, each address and format from the service's own docs (looked up 2026-12-28).
//   api     what its requests start with           shape  a file in `shapes`
//   keys    the page where it gives keys           proof  asked with the key where the list of models is open to anyone
//   usage   false where the docs have no `stream_options`; the counts come without asking there
module.exports = {
  deepseek: { name: 'DeepSeek', api: 'https://api.deepseek.com/anthropic/v1', shape: 'messages', keys: require('./providers/deepseek').keys, models: require('./providers/deepseek').list },
  openai: { name: 'OpenAI', api: 'https://api.openai.com/v1', shape: 'responses', keys: 'https://platform.openai.com/api-keys', about: 'GPT models. A ChatGPT subscription does not pay for this.' },
  openrouter: { name: 'OpenRouter', api: 'https://openrouter.ai/api/v1', shape: 'chat', keys: 'https://openrouter.ai/settings/keys', proof: 'https://openrouter.ai/api/v1/key', about: 'Models of many companies with one key.' },
  gemini: { name: 'Google Gemini', api: 'https://generativelanguage.googleapis.com/v1beta/openai', shape: 'chat', keys: 'https://aistudio.google.com/apikey', about: 'Gemini models from Google.' },
  grok: { name: 'Grok', api: 'https://api.grok.com/v1', shape: 'responses', keys: 'https://console.x.ai/team/default/api-keys', about: 'Grok models.' },
  groq: { name: 'Groq', api: 'https://api.groq.com/openai/v1', shape: 'chat', keys: 'https://console.groq.com/keys', about: 'Open models, answered very fast.' },
  mistral: { name: 'Mistral', api: 'https://api.mistral.ai/v1', shape: 'chat', usage: false, keys: 'https://console.mistral.ai', about: 'Mistral models, from France.' },
};
