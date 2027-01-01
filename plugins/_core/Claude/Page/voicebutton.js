var VOICE_MODEL = '[data-testid=epitaxy-cds-model-selector]';
function voiceButton(node) {
  var button = node && node.closest ? node.closest('button') : null;
  return button && button.getAttribute('aria-label') === 'Talk to Claude' ? button : null;
}
function voiceLabel(button) {
  var pane = button.closest('[data-session-id]') || button.closest('.epitaxy-prompt');
  var selector = pane && pane.querySelector(VOICE_MODEL);
  var label = selector && selector.getAttribute('aria-label');
  return label && label.replace(/^Model:\s*/, '');
}
