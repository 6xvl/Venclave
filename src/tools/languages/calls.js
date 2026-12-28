// Everything a plugin can ask for; add one here and every language has it.
//   args    what it takes, checked by the gate before run: 'text', 'number' or 'any'
//   listed  it reaches Claude or the user: a plugin that has "uses" must name it there
//   run     function(gate, ...arguments)
const fs = require('fs');
const path = require('path');

const ANSWER_MS = 5000;

function store(gate) { return path.join(gate.dataDir, gate.name + '.json'); }
function saved(gate) {
  let raw;
  try { raw = fs.readFileSync(store(gate), 'utf8'); } catch (e) { return {}; }
  try { return JSON.parse(raw); } catch (e) { throw new Error('saved data is damaged: ' + store(gate)); }
}

module.exports = {
  // log(text): a line in Venclave's log.
  log: { args: { text: 'any' }, run(gate, line) { gate.log(String(line).slice(0, 2000)); } },

  // css(text): the plugin's stylesheet, on every Claude page until it stops. Calling it again replaces it.
  css: {
    args: { sheet: 'text' }, listed: true,
    run(gate, sheet) {
      const keys = new Map();
      let gone = false;
      const add = wc => {
        Promise.resolve(wc.insertCSS(sheet)).then(k => {
          if (!gone) { keys.set(wc, k); return; }
          if (!wc.isDestroyed()) return wc.removeInsertedCSS(k);
        }).catch(() => {});
      };
      gate.keep('css', () => {
        gone = true;
        gate.onPage.delete('css');
        for (const [wc, k] of keys) { if (!wc.isDestroyed()) Promise.resolve(wc.removeInsertedCSS(k)).catch(() => {}); }
      });
      if (!sheet) return;
      gate.onPage.set('css', add);
      gate.pages().forEach(add);
    },
  },

  // js(code): runs in Claude's pages. `return` gives a value back, the first page's.
  js: {
    args: { code: 'text' }, listed: true,
    async run(gate, code) {
      const pages = gate.pages();
      if (!pages.length) return null;
      const runs = pages.map(wc => Promise.resolve(wc.executeJavaScript(`(async()=>{${code}\n})()`, true)));
      runs.slice(1).forEach(r => r.catch(() => {}));
      let timer;
      const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('the page gave no answer in 5 seconds')), ANSWER_MS); });
      try {
        const v = await Promise.race([runs[0], late]);
        return v === undefined ? null : JSON.parse(JSON.stringify(v));
      } finally { clearTimeout(timer); }
    },
  },

  // get(key), set(key, value): kept between starts, in %APPDATA%\Venclave\data.
  get: {
    args: { key: 'text' },
    run(gate, key) {
      const all = saved(gate);
      return Object.prototype.hasOwnProperty.call(all, key) ? all[key] : null;
    },
  },
  set: {
    args: { key: 'text', value: 'any' },
    run(gate, key, value) {
      const all = saved(gate);
      if (value === undefined || value === null) delete all[key];
      else Object.defineProperty(all, key, { value, enumerable: true, configurable: true, writable: true });
      fs.mkdirSync(gate.dataDir, { recursive: true });
      const tmp = store(gate) + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(all, null, 2));
      fs.renameSync(tmp, store(gate));
    },
  },

  // setting(key): what the user chose in the panel, or the default from plugin.json.
  setting: { args: { key: 'text' }, run(gate, key) { return gate.settings.get(key); } },

  // every(seconds, id): a "timer" event with that id, again and again.
  every: {
    args: { seconds: 'number', id: 'any' },
    run(gate, seconds, id) {
      if (!(seconds >= 0.1 && seconds <= 86400)) throw new Error('every needs 0.1 to 86400 seconds');
      const t = setInterval(() => gate.emit('timer', id), seconds * 1000);
      gate.keep('timer ' + id, () => clearInterval(t));
    },
  },

  // notice({ type, title, text, buttons }, id): a note, question or problem in Claude's window. What the person pressed, or
  // "closed", comes back as an "answer" event with that id. A note has no answer.
  notice: {
    args: { about: 'any', id: 'any' }, listed: true,
    run(gate, about, id) {
      const queue = require(path.join(globalThis.__claudePlugins.dir, '_core', 'Notices', 'queue.js'));   // it is updated with the plugins
      queue.show(about, { gate, answered: button => gate.emit('answer', { id, button }) });
      if (!gate.cleanups.has('notices')) gate.keep('notices', () => queue.leave(gate));
    },
  },

  // notify(text): a Windows notification.
  notify: {
    args: { body: 'text' }, listed: true,
    run(gate, body) {
      new gate.electron.Notification({ title: gate.name, body: body.slice(0, 500) }).show();
    },
  },
};
