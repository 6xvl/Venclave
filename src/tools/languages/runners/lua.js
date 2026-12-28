const fs = require('fs');
const { LuaFactory } = require('./wasmoon');
const { call, serve } = require('./line');

const nil = v => v === null ? undefined : v;
const handlers = {};
const timers = [];

new LuaFactory(require('path').join(__dirname, 'wasmoon/glue.wasm')).createEngine({ enableProxy: false }).then(lua => {
  const show = v => v === undefined || v === null ? 'nil' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  lua.global.set('print', (...a) => { call('log', a.map(show).join('\t')); });
  const venclave = {
    log: t => { call('log', show(t)); },
    css: t => { call('css', t); },
    js: code => nil(call('js', code)),
    get: key => nil(call('get', key)),
    set: (key, value) => { call('set', key, value); },
    setting: k => call('setting', k),
    notify: t => { call('notify', t); },
    on: (event, fn) => { (handlers[event] ||= []).push(fn); },
    every: (seconds, fn) => { call('every', seconds, timers.push(fn) - 1); },
  };
  lua.global.set('venclave', venclave);
  // Only what stays inside: no files, no programs, no loading of code from outside.
  // debug goes too: its registry still holds all of the others.
  lua.doStringSync('os = { time = os.time, clock = os.clock, date = os.date, difftime = os.difftime } io = nil package = nil require = nil dofile = nil loadfile = nil debug = nil');
  serve((event, data) => {
    if (event === 'start') lua.doStringSync(fs.readFileSync(process.argv[2], 'utf8'));
    if (event === 'timer') timers[data]();
    for (const fn of handlers[event] || []) fn();
  });
}).catch(e => { console.error(e && e.message || e); process.exit(1); });
