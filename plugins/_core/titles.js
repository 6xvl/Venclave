// What people and chats read. The folder's name stays the key: choices, settings and updates are saved under it.
const TITLES = {
  ChatSearch: 'Chat search',
  ChatSleep: 'Sleeping chats',
  ClaudeCodePrivacy: 'Privacy switches',
  Forget: 'Forget chat context',
  ContextView: 'What fills a chat',
  Control: 'Venclave itself',
  Door: 'Memory report',
  Limits: 'Limits',
  MomusLite: 'Momus Lite',
  NetworkInspector: 'Network log',
  PagePatches: 'Media in chats',
  PdfOnDemand: 'Lighter PDFs',
  PluginsV2: 'Venclave panel',
  ReloadChat: 'Reload a chat',
  SmartRouter: 'Smart Router',
  SmoothSidebar: 'Sliding sidebar',
  ToThisPC: 'Continue on this PC',
  TurnCost: 'Answer costs',
  Undo: 'Undo edits',
  WindowClean: 'Window memory saver',
};
module.exports = { TITLES, title: name => Object.hasOwn(TITLES, name) ? TITLES[name] : name };
