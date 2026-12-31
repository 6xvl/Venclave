var BOX = '.ProseMirror', SESSION = 'data-session-id';
function messageBox() { return document.querySelector(BOX + '[contenteditable=true]'); }
function editableField() { return document.querySelector('[contenteditable=true]'); }
function reducedMotion() { return document.querySelector('[data-reduce-motion="true"]'); }
function messageBoxes() { return Array.from(document.querySelectorAll(BOX)); }
function messagePane(node) { return node.closest('[' + SESSION + ']'); }
function messageCard() {
  var box = document.activeElement && document.activeElement.closest(BOX) || document.querySelector(BOX);
  return box && (box.closest('[data-cds="ChatComposer"]') || box);
}
function menuPoint(name, when, way, without, right) {
  return { name: name, when: when, ways: [way], many: true, right: right || Boolean, without: without };
}
var MESSAGE_BOX = menuPoint('the message box', '[data-cds="ChatComposer"] [contenteditable=true]', BOX, 'agent names in messages');
