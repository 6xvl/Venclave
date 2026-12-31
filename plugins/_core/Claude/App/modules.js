// The files Claude has loaded, where its own parts are found.
module.exports = ctx => ctx.modules || process.mainModule?.require('module')._cache || {};
