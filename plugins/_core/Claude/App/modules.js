// The files Claude has loaded, where its own parts are found.
module.exports = ctx => ctx.modules || process.mainModule?.require('module')._cache || {};
module.exports.required = ctx => ctx?.modules || process.mainModule.require('module')._cache;
module.exports.local = ctx => ctx.modules || require('module')._cache;
module.exports.load = file => process.mainModule.require(file);
