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
  if (s.unfinished && s.failed) return 'The update is not finished. The next start of Claude finishes it or takes it back.';
  if (s.done?.installer) return 'Run the Venclave installer yourself from the release page in the panel. It closes and reopens Claude.';
  if (s.unfinished || s.done?.restart) return 'The person can click "Finish now" in the Venclave panel to finish the update. No restart is needed; it cuts off answers from other providers.';
  if (s.offer?.installer && !s.offer.files) return 'Run the Venclave installer yourself from the release page in the panel.';
  if (s.failed || s.quiet) return 'Check the Venclave panel or try again later; the updater could not finish.';
  if (s.offer?.files) return 'Install the offered Venclave update.';
  return 'No action is needed.';
}

module.exports = async (host, op, live, root) => {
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
  if (!live() || running(host, 'Updates') !== updater) return 'The updater changed; check again before installing.';
  s = status();
  if (s.busy) return 'The Venclave updater is busy; try again when it finishes.';
  if (!s.quiet && !s.unfinished && s.offer?.files) {
    const offered = version(s.offer.version);
    if (!offered) return 'Check the Venclave panel for the offered update.';
    await updater.update();
    s = status();
  }
  return next(s);
};
