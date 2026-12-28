#!/usr/bin/env node
// Toolbox for Venclave, the Claude-app mod. One command per thing I kept re-scripting by hand.
//   node tools\t.js arm              inspector up (left open) + sync enabled plugins from %APPDATA%\Venclave\plugins.json
//   node tools\t.js plugins          list plugins and their on/off state
//   node tools\t.js plugin <Name> on|off|toggle|status|reload   toggle or hot-reload one plugin by folder name
//   node tools\t.js eval <args...>   pass through to door.js: -e "code" | file.js  [--main | --wc N]
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const L = require('./lib');
const languages = require('./languages');

const [cmd, ...rest] = process.argv.slice(2);

const sh = (c, a, opts = {}) => spawnSync(c, a, { encoding: 'utf8', windowsHide: true, ...opts });
const out = s => process.stdout.write(s.endsWith('\n') ? s : s + '\n');

const USER_DIR = path.join(process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming'), 'Venclave');
const PLUGIN_DIR = path.join(USER_DIR, 'plugins');
const STATE_FILE = path.join(USER_DIR, 'plugins.json');

function readPluginsState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) || {}; } catch (e) { return {}; }
}
function pluginNames() {
  const dir = PLUGIN_DIR;
  const names = new Set();
  const add = (base, core) => {
    try {
      for (const d of fs.readdirSync(base, { withFileTypes: true })) {
        if (!d.isDirectory() || (!core && d.name.startsWith('_'))) continue;
        if (languages.find(path.join(base, d.name))) names.add(d.name);
      }
    } catch (e) {}
  };
  add(path.join(dir, '_core'), true);
  add(dir, false);
  return [...names].sort();
}
function corePluginNames() {
  const base = path.join(PLUGIN_DIR, '_core');
  try {
    return fs.readdirSync(base, { withFileTypes: true }).filter(d => d.isDirectory() && languages.find(path.join(base, d.name))).map(d => d.name);
  } catch (e) { return []; }
}
function hostStatus(name) {
  const expr = name
    ? `return JSON.stringify(globalThis.__claudePlugins?.status?.(${JSON.stringify(name)}) ?? null)`
    : `return JSON.stringify(globalThis.__claudePlugins?.status?.() ?? null)`;
  const r = sh('node', [L.DOOR, '-e', expr, '--main']);
  return (r.stdout || '').trim() || (r.stderr || '').trim();
}
function localPluginList() {
  const st = readPluginsState();
  const core = new Set(corePluginNames());
  const names = new Set([...pluginNames(), ...Object.keys(st)]);
  return [...names].sort().map(name => {
    if (core.has(name)) return `${name}: core (always on)`;
    const on = Object.prototype.hasOwnProperty.call(st, name) ? st[name] === true : null;
    return `${name}: ${on === null ? 'unset' : on ? 'on' : 'off'}`;
  }).join('\n');
}

async function arm() {
  out(await L.ensureInspector(out));                     // leave inspector OPEN for live eval after
  L.runPlugins(out);
  out('plugins synced; inspector left open on :9231 for live eval');
}

async function listPlugins() {
  if (await L.inspectorUp()) {
    const raw = hostStatus();
    try {
      const list = JSON.parse(raw);
      if (Array.isArray(list)) {
        out(list.map(p => `${p.name}${p.core ? ' [core]' : ''}: ${p.enabled ? 'on' : 'off'}${p.started ? ' (started)' : ''}${p.error ? ' ERROR ' + p.error : ''}${p.description ? ' - ' + p.description : ''}`).join('\n'));
        return;
      }
    } catch (e) {}
    out(raw);
  } else out(localPluginList());
}

async function pluginCmd(args) {
  const name = args[0];
  const action = args[1] || 'status';
  if (!name) { out('usage: t plugin <Name> on|off|toggle|status|reload'); return; }
  if ((action === 'on' || action === 'off' || action === 'toggle') && corePluginNames().includes(name)) {
    out(`${name}: core plugin, always on`);
    return;
  }
  if (action === 'reload') {
    const wasUp = await L.inspectorUp();
    if (!wasUp) out(await L.ensureInspector(out));
    const expr = `return (async()=>{const h=globalThis.__claudePlugins;if(!h)return 'no plugin host';await h.reload(${JSON.stringify(name)});return JSON.stringify(h.status(${JSON.stringify(name)}));})()`;
    const r = sh('node', [L.DOOR, '-e', expr, '--main']);
    out((r.stdout || '').trim() || (r.stderr || '').trim());
    if (!wasUp) L.closeInspector(out);
    return;
  }
  if (action === 'on' || action === 'off' || action === 'toggle') {
    const state = readPluginsState();
    const cur = state[name] === true;
    state[name] = action === 'on' ? true : action === 'off' ? false : !cur;
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
    const wasUp = await L.inspectorUp();
    if (!wasUp) out(await L.ensureInspector(out));
    L.runPlugins(out);
    out(hostStatus(name));
    if (!wasUp) L.closeInspector(out);
    return;
  }
  if (await L.inspectorUp()) out(hostStatus(name));
  else {
    const st = readPluginsState();
    out(JSON.stringify({ name, enabled: st[name] === true, inspector: 'down' }));
  }
}

function doorEval(args) {
  const r = sh('node', [L.DOOR, ...args], { stdio: 'inherit' });
  process.exit(r.status || 0);
}

(async () => {
  switch (cmd) {
    case 'arm': await arm(); break;
    case 'plugins': await listPlugins(); break;
    case 'plugin': await pluginCmd(rest); break;
    case 'eval': doorEval(rest); break;
    default:
      out('commands: arm | plugins | plugin <Name> on|off|toggle|status|reload | eval <args>');
  }
})().catch(e => { out('ERR ' + (e.stack || e.message)); process.exit(1); });
