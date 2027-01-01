// Codex with the ChatGPT login that the Codex app keeps on this PC. Codex renews it, this only reads it.
const fs = require('fs'), os = require('os'), path = require('path');
const home = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');

module.exports = {
  name: 'Codex',
  url: 'https://chatgpt.com/backend-api/codex/responses',
  shape: 'responses',
  keeps: 'session-id',   // requests that name the same one here reach the computer that has read the chat before; else each call pays for all of it again
  tools: ['Read', 'Edit', 'Write', 'Grep', 'Glob', 'Bash', 'PowerShell'],   // all its agent gets: every tool of a chat is sent along with each request
  headers() {
    let tokens;
    try { ({ tokens } = JSON.parse(fs.readFileSync(path.join(this.folder || home(), 'auth.json'), 'utf8'))); } catch (e) {}
    if (!tokens || !tokens.access_token) throw new Error(this.name + ' is not signed in on this PC. Open Codex and sign in with ChatGPT.');
    return { authorization: 'Bearer ' + tokens.access_token, 'chatgpt-account-id': tokens.account_id, originator: 'venclave' };
  },
  get models() { return Object.fromEntries(list(this.folder).map(m => [m.slug, m.display_name.replace(/^(GPT-[\d.]+)-/, '$1 ')])); },
  get rooms() { return Object.fromEntries(list(this.folder).map(m => [m.slug, Math.floor(m.context_window * (m.effective_context_window_percent || 100) / 100)])); },
  get main() { const ids = Object.keys(this.models); return ids.find(id => id.endsWith('-sol')) || ids[0]; },
  get small() { const ids = Object.keys(this.models); return ids.find(id => id.endsWith('-luna')) || ids[0]; },
};

function list(folder) {
  try {
    return JSON.parse(fs.readFileSync(path.join(folder || home(), 'models_cache.json'), 'utf8')).models.filter(m => m.visibility === 'list');
  } catch { return []; }
}
