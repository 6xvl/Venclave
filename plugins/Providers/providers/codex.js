// Codex with the ChatGPT login that the Codex app keeps on this PC. Codex renews it, this only reads it.
const fs = require('fs'), os = require('os'), path = require('path');
const home = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');

module.exports = {
  name: 'Codex',
  url: 'https://chatgpt.com/backend-api/codex/responses',
  shape: 'responses',
  headers() {
    let tokens;
    try { ({ tokens } = JSON.parse(fs.readFileSync(path.join(home(), 'auth.json'), 'utf8'))); } catch (e) {}
    if (!tokens || !tokens.access_token) throw new Error('Codex is not signed in on this PC. Open Codex and sign in with ChatGPT.');
    return { authorization: 'Bearer ' + tokens.access_token, 'chatgpt-account-id': tokens.account_id, originator: 'venclave' };
  },
  // Codex writes down which models this account has.
  get models() {
    try {
      const { models } = JSON.parse(fs.readFileSync(path.join(home(), 'models_cache.json'), 'utf8'));
      return Object.fromEntries(models.filter(m => m.visibility === 'list').map(m => [m.slug, m.display_name.replace(/^(GPT-[\d.]+)-/, '$1 ')]));
    } catch (e) { return {}; }
  },
  get main() { const ids = Object.keys(this.models); return ids.find(id => id.endsWith('-sol')) || ids[0]; },
  get small() { const ids = Object.keys(this.models); return ids.find(id => id.endsWith('-luna')) || ids[0]; },
};
