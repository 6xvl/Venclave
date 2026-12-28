// The Python on this PC, with everything installed in it.
const path = require('path');
module.exports = {
  name: 'Python',
  ext: 'py',
  // -B: no __pycache__, which would look like an edit to the plugin and reload it.
  command: (file, tools) => [tools.program('python'), '-B', '-u', path.join(__dirname, '../runners/python.py'), file],
};
