const fs = require('node:fs');
const path = require('node:path');
const { definePlugin } = require('../../_api');
const { engines, starters } = require('../engines');

const intro = "This Claude app has Venclave, which adds the features below. When one fits what the person wants, use it, or mention it in one short line. Don't list them unasked, and don't repeat an offer the person passed over. Use ToolSearch first if needed. The Venclave panel in the sidebar is where the person switches plugins on and off.";
let active;

function collect(host, running, log) {
  if (!host) return '';
  const catalog = host._catalog();
  let text = intro;
  for (const name of [...running.keys()].sort()) {
    const info = catalog.get(name);
    if (!info || /private/i.test(info.file)) continue;
    let note;
    try { note = fs.readFileSync(path.join(path.dirname(info.file), 'tell.md'), 'utf8').trim(); }
    catch { continue; }
    if (!note) continue;
    if (note.length <= 700 && text.length + 2 + note.length <= 4000) text += '\n\n' + note;
    else log(`${name}: tell.md does not fit`);
  }
  return text === intro ? '' : text;
}

function write(file, text) {
  let before = '';
  try { before = fs.readFileSync(file, 'utf8'); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (before === text) return;
  const tmp = file + '.new';
  try {
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  } finally { fs.rmSync(tmp, { force: true }); }
}

module.exports = definePlugin({
  name: 'Introduce',
  settings: { tell: { type: 'switch', label: 'Tell new chats about Venclave', default: true } },
  async start(ctx) {
    const on = await ctx.venclave.setting('tell') !== false;
    const folder = path.join(ctx.userDir, 'data', 'Introduce');
    const file = path.join(folder, 'tell.txt');
    if (!on) return write(file, '');
    fs.cpSync(path.join(ctx.pluginDir, 'engine'), folder, { recursive: true });
    let previous;
    const check = () => {
      const host = globalThis.__claudePlugins;
      const running = new Map([...host?.entries || []].filter(([, entry]) => entry.started && !entry.error));
      if (previous?.size === running.size && [...running].every(([name, entry]) => previous.get(name) === entry)) return;
      try {
        write(file, collect(host, running, ctx.log));
        previous = running;
      }
      catch (e) { ctx.log(e.message); }
    };
    const modules = ctx.modules || process.mainModule.require('module')._cache;
    const detach = engines(starters(ctx.electron, modules), () => null, null, folder);
    active = { file, detach, timer: setInterval(check, 250).unref() };
    check();
  },
  stop() {
    const state = active;
    active = null;
    if (!state) return;
    clearInterval(state.timer);
    try { write(state.file, ''); }
    finally { state.detach(); }
  },
});
