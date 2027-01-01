const fs = require('node:fs');
const path = require('node:path');
const { definePlugin } = require('../../_api');
const { engines, starters } = require('../Claude/App/engines');
const { title } = require('../titles');

const intro = "This Claude app has Venclave CC (Venclave for short), which adds the features below. When one fits what the person wants, use it, or mention it in one short line. Don't list them unasked, and don't repeat an offer the person passed over. Use ToolSearch first if needed. The Venclave panel in the sidebar is where the person switches plugins on and off.";
let active;

const MOST = 1200, ALL = 7000;   // characters of one how-to, and of everything a chat is told
const clean = text => String(text || '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
function read(file) { try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; } }

function collect(host, log) {
  const catalog = host?._catalog() || new Map();
  for (const [name, info] of catalog) if (/private/i.test(info.file)) catalog.delete(name);
  const states = Object.create(null);
  const also = [], off = [], notes = [];
  for (const { name: key, enabled, error, description, settings } of host?.list() || []) {
    const info = catalog.get(key), name = title(key);
    if (!info) continue;
    let note = '';
    if (enabled && !error || info.core) {
      note = read(path.join(path.dirname(info.file), 'tell.md'));
    }
    if (info.core && !note) continue;
    if (!enabled || error) {
      const state = enabled ? 'failed' : 'off';
      const line = clean(description).split(/(?<=[.!?])\s/, 1)[0].slice(0, 120).trimEnd();
      const label = '- ' + name + (enabled ? ' (on, but it did not start)' : '') + ':';
      off.push({ label, line });
      states[key] = { title: name, state, text: line ? label + ' ' + line : label };
    } else {
      if (!note && !info.core) also.push(name);
      notes.push({ head: '## ' + name, name, note });
      states[key] = { title: name, state: 'on', text: note.length <= MOST ? note : '' };
      // A part with a switch of its own, like Crews in Bots, has its how-to in tell.<setting>.md.
      for (const { key: setting, type, label, value } of settings || []) {
        const how = type === 'switch' && read(path.join(path.dirname(info.file), `tell.${setting}.md`));
        if (!how) continue;
        const [part, ...what] = clean(label).split(': '), full = name + ' > ' + part;
        const row = { label: '- ' + full + ':', line: what.join(': ').slice(0, 120).trimEnd() };
        if (value === true) notes.push({ head: '### ' + full, name: full, note: how });
        else off.push(row);
        states[`${key}/${setting}`] = { title: full, ...(value === true ? { state: 'on', text: how.length <= MOST ? how : '' } : { state: 'off', text: (row.label + ' ' + row.line).trimEnd() }) };
      }
    }
  }
  const tail = [];
  if (also.length) tail.push('Also on: ' + also.join(', ') + '.');
  if (off.length) {
    const heading = 'Off (only offer one when it fits what the person wants; it is turned on with the venclave tool or in the panel):\n';
    const size = off.reduce((sum, row) => sum + row.label.length + 1, 0);
    const room = ALL - intro.length - heading.length - size - (tail[0]?.length || 0) - 4;
    const full = off.reduce((sum, row) => sum + row.line.length + 1, 0);
    const limit = full <= room ? 120 : Math.max(0, Math.floor(room / off.length) - 1);
    tail.push(heading + off.map(({ label, line }) => (label + ' ' + line.slice(0, limit)).trimEnd()).join('\n'));
  }
  const end = tail.length ? '\n\n' + tail.join('\n\n') : '';
  let text = intro;
  for (const { head, name, note } of notes) {
    if (!note) continue;
    const section = '\n\n' + head + ' (on)\n' + note;
    if (note.length <= MOST && text.length + section.length + end.length <= ALL) text += section;
    else log(name + ': tell.md does not fit');
  }
  return { text: text === intro && !end ? '' : text + end, states };
}

const chatFile = /^[a-z0-9_-]+\.json$/i;
function prune(folder) {
  fs.mkdirSync(folder, { recursive: true });
  const files = fs.readdirSync(folder, { withFileTypes: true })
    .filter(entry => entry.isFile() && chatFile.test(entry.name))
    .map(entry => path.join(folder, entry.name));
  if (files.length <= 300) return;
  const newest = files.map(file => [file, fs.statSync(file).mtimeMs]).sort((a, b) => b[1] - a[1]);
  for (const [file] of newest.slice(300)) fs.rmSync(file, { force: true });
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
  async start(ctx) {
    const folder = path.join(ctx.userDir, 'data', 'Introduce');
    const file = path.join(folder, 'tell.txt');
    const stateFile = path.join(folder, 'state.json');
    try { prune(path.join(folder, '..', 'IntroduceChats')); }
    catch (e) { ctx.log(e.message); }
    fs.cpSync(path.join(ctx.pluginDir, 'engine'), folder, { recursive: true });
    let previous, previousHost, entries = [];
    const check = () => {
      const host = globalThis.__claudePlugins;
      if (previous !== undefined && host?._chains?.size) return;
      try {
        const key = JSON.stringify([
          host?._stateSignature?.(), [...host?._seen || []], [...host?.lastErrors || []],
          [...host?.entries || []].map(([name, entry]) => [name, !!entry.error]),
        ]);
        // A changed setting starts the plugin anew, with a new entry.
        const now = [...host?.entries?.values() || []];
        if (previousHost === host && previous === key && now.length === entries.length && now.every((entry, i) => entry === entries[i])) return;
        const { text, states } = collect(host, ctx.log);
        write(file, text);
        write(stateFile, JSON.stringify(states));
        previousHost = host;
        entries = now;
        previous = key;
      }
      catch (e) { ctx.log(e.message); }
    };
    const modules = require('../Claude/App/modules').required(ctx);
    const detach = engines(starters(ctx.electron, modules), () => null, null, folder);
    active = { file, stateFile, detach, timer: setInterval(check, 250).unref() };
    check();
  },
  stop() {
    const state = active;
    active = null;
    if (!state) return;
    clearInterval(state.timer);
    try { write(state.stateFile, ''); }
    finally {
      try { write(state.file, ''); }
      finally { state.detach(); }
    }
  },
});
