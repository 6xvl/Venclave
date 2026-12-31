const notices = () => {
  const host = globalThis.__claudePlugins;
  if (host?.noticeQueue) return host.noticeQueue();
  // Venclave 0.2.1 and older, until the loader is updated too.
  if (host?.entries?.get('Notices')?.started) return require(require('path').join(host.dir, '_core', 'Notices', 'queue.js'));
};
const words = {
  credits: 'has no credits left.', limit: 'has reached its request limit.', key: 'needs a valid key.',
  off: 'is not answering.', gone: 'no longer has that service or voice.', cut: 'stopped before the audio was complete.',
  other: 'could not complete the request.',
};
function failure(error, fallback = 'other') {
  const code = Object.hasOwn(words, error?.code) ? error.code : fallback;
  const retryAt = code === 'limit' && Number.isFinite(error?.retryAt) && error.retryAt > 0 && error.retryAt < 8640000000000000 ? error.retryAt : undefined;
  return { code, retryAt, reason: `The speech service ${words[code]}` };
}
function show({ slot, name, problem, suggestion, open, resume }) {
  const settings = 'Open voice settings';
  const swap = suggestion && `Switch to ${suggestion.name.slice(0, suggestion.paid ? 11 : 20)}${suggestion.paid ? ' (paid)' : ''}`;
  const again = problem.retryAt ? ` Try again after ${new Date(problem.retryAt).toLocaleString()}.` : '';
  notices()?.show({ type: 'question', title: 'Voice stopped', text: `${name} ${words[problem.code]}${again}`, buttons: [...(swap ? [swap] : []), settings] }, {
    slot, answered(button) { if (button === settings) open(); else if (swap && button === swap) resume(suggestion.voice); },
  });
}
module.exports = { failure, show, drop: slot => notices()?.drop(slot) };
