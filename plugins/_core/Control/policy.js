// What a chat may change. A web page can lead a chat, so what isn't named here is asked, or stays in the panel.
//   free     turned on and off without a question, after the person turned it on once
//   settings free to change       asked: shown, and changed after the person's click
const known = {
  SmoothSidebar: { free: true },
  ContextView: { free: true },
  Inbox: { free: true },
  ReloadChat: { free: true },
  TurnCost: { asked: ['when'] },   // it tells what a chat costs
  ChatSleep: { free: true, settings: ['minutes'] },
  WindowClean: { free: true, settings: ['grown'] },
  SmartRouter: { asked: ['claude', 'codex', 'local', 'deepseek', 'orchestrate', 'ui', 'code', 'debug', 'review', 'research', 'writing', 'plan'] },
  Bots: { settings: ['sounds'], asked: ['crews'] },
};
const word = /^[\w -]{1,80}$/;
const label = value => typeof value === 'string' && value.length <= 80 && !/[\p{Cc}\p{Cf}]/u.test(value);
const of = plugin => Object.hasOwn(known, plugin.name) ? known[plugin.name] : {};

function visible(plugin, setting) {
  const { settings = [], asked = [] } = of(plugin);
  return (setting.public === true || settings.includes(setting.key) || asked.includes(setting.key)) &&
    (['switch', 'number', 'color'].includes(setting.type) || setting.type === 'choice' && setting.options.every(label));
}

function ask(host, plugin, action, setting) {
  const { free, settings = [] } = of(plugin);
  if (setting) return setting.paid === true || !settings.includes(setting.key);
  return !free || (action === 'on' && !host.wasEnabled(plugin.name));
}

module.exports = { ask, visible, word, known };
