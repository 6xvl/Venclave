const fs = require('node:fs');
const path = require('node:path');
const { running } = require('../plugin-actions');

const version = value => typeof value === 'string' && /^[\d.]{1,30}$/.test(value) ? value : null;

function installed(root) {
  const versions = ['config.json', 'updates/state.json'].map(file => {
    try {
      const value = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8').replace(/^\uFEFF/, '')).version;
      return typeof value === 'string' && /^v?\d+\.\d+\.\d+$/.test(value) ? version(value.replace(/^v/, '')) : null;
    } catch { return null; }
  });
  return versions.filter(Boolean).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0] ?? null;
}

function next(s) {
  if (s.done?.installer) return 'Run the Venclave installer yourself from the release page in the panel' + (s.done.restart ? ', then restart Claude.' : '.');
  if (s.unfinished || s.done?.restart) return 'Restart Claude to finish the Venclave update.';
  if (s.offer?.installer && !s.offer.files) return 'Run the Venclave installer yourself from the release page in the panel.';
  if (s.failed || s.quiet) return 'Check the Venclave panel or try again later; the updater could not finish.';
  if (s.offer?.files) return 'Install the offered Venclave update.';
  return 'No action is needed.';
}

module.exports = async (host, op, confirm, live, root) => {
  let updater;
  try { updater = running(host, 'Updates'); }
  catch {
    if (op === 'version') return { installed: installed(root), newestKnown: null, next: 'The updater is off.' };
    return 'The Venclave updater is not running.';
  }
  const status = () => updater.status();
  let s = status();
  if (op === 'version') return { installed: version(s.version), newestKnown: version(s.latest || s.newer || s.offer?.version || s.done?.version), next: next(s) };
  if (s.busy) return 'The Venclave updater is busy; try again when it finishes.';
  await updater.check();
  s = status();
  if (!s.quiet && !s.unfinished && s.offer?.files) {
    const offered = version(s.offer.version);
    if (!offered) return 'Check the Venclave panel for the offered update.';
    const decision = await confirm(`Install Venclave ${offered}${s.offer.installer ? ' plugin and runtime files (not the installer)' : ''}?`);
    if (decision !== 'Allow') return `No change: ${decision}.`;
    if (!live() || running(host, 'Updates') !== updater || status().offer?.version !== offered || status().busy || !status().offer?.files) return 'The offered update changed; check again before installing.';
    await updater.update();
    s = status();
  }
  return next(s);
};
