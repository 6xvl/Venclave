// A theme: the file is the whole plugin.
const fs = require('fs');
module.exports = {
  name: 'CSS',
  ext: 'css',
  module: file => ({ description: '', defaultEnabled: false, start: ctx => ctx.venclave.css(fs.readFileSync(file, 'utf8')) }),
};
