// Additional settings that a chat may inspect and change.
const known = {
  TurnCost: { settings: ['when'] },   // it tells what a chat costs
  ChatSleep: { settings: ['minutes'] },
  WindowClean: { settings: ['grown'] },
  SmartRouter: { settings: ['claude', 'codex', 'local', 'deepseek', 'orchestrate', 'room', 'reset', 'pace', 'wish', 'record', 'split', 'ui', 'code', 'debug', 'review', 'research', 'writing', 'plan'] },
  Bots: { settings: ['sounds', 'crews'] },
};
const word = /^[\w -]{1,80}$/;
const label = value => typeof value === 'string' && value.length <= 80 && !/[\p{Cc}\p{Cf}]/u.test(value);
const of = plugin => Object.hasOwn(known, plugin.name) ? known[plugin.name] : {};

function visible(plugin, setting) {
  const { settings = [] } = of(plugin);
  return (setting.public === true || settings.includes(setting.key)) &&
    (['switch', 'number', 'color'].includes(setting.type) || setting.type === 'choice' && setting.options.every(label));
}

module.exports = { visible, word, known };
