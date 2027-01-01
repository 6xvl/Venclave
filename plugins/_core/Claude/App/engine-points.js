const point = require('./point');
module.exports = {
  start: point('engine start', 'starting chats', ['startProcess', 'commandLine', 'environment', 'spawnSessionQuery', 'stream-json']),
  settings: point('model settings', 'switching models', ['sessionModelSettings', 'childModel', 'setModel', 'applyModelByRestart', 'setAvailableCodeModels', 'availableCodeModelIds']),
};
