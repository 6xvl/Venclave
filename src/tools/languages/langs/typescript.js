// Node removes the types; nothing is checked. Imports are written as require().
const fs = require('fs');
const path = require('path');
const Module = require('module');

module.exports = {
  name: 'TypeScript',
  ext: 'ts',
  module(file) {
    if (typeof Module.stripTypeScriptTypes !== 'function') throw new Error('this version of Claude cannot read TypeScript');
    const m = new Module(file);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m._compile(Module.stripTypeScriptTypes(fs.readFileSync(file, 'utf8'), { mode: 'transform' }), file);
    return m.exports;
  },
};
