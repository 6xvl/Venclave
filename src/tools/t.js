#!/usr/bin/env node
// Toolbox for Venclave, the Claude-app mod. One command per thing I kept re-scripting by hand.
//   node tools\t.js arm              inspector up (left open) + sync enabled plugins from %APPDATA%\Venclave\plugins.json
//   node tools\t.js plugins          list plugins and their on/off state
//   node tools\t.js plugin <Name> on|off|toggle|status|reload   toggle or hot-reload one plugin by folder name
//   node tools\t.js eval <args...>   pass through to door.js: -e "code" | file.js  [--main | --wc N]
//   node tools\t.js dom              dump imggen container + stray-anchor state on wc 2
//   node tools\t.js gen "<prompt>"   generate a test image through the bridge, print its /media url
//   node tools\t.js bridge status|restart|selftest   manage claude_bridge.py (pythonw, :8113)
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const L = require('./lib');
const languages = require('./languages');

const PY = 'C:\\Python314\\pythonw.exe';
const PYW_EXE = 'C:\\Python314\\python.exe';            // for selftest (want stdout)
const BRIDGE_URL = 'http://127.0.0.1:8113';
const [cmd, ...rest] = process.argv.slice(2);

const sh = (c, a, opts = {}) => spawnSync(c, a, { encoding: 'utf8', windowsHide: true, ...opts });
const out = s => process.stdout.write(s.endsWith('\n') ? s : s + '\n');

const USER_DIR = path.join(process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming'), 'Venclave');
const PLUGIN_DIR = path.join(USER_DIR, 'plugins');
const BRIDGE = path.join(PLUGIN_DIR, 'GPTRoute', 'claude_bridge.py');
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

async function dom() {
  const js = `
    var conts=[].map.call(document.querySelectorAll('[id^=imggen-]'),function(c){return {id:c.id,shown:Math.round(c._shown||0),target:c._target,revealed:!!c._revealed,hasImg:!!c.querySelector('img'),inDom:document.body.contains(c)};});
    var stray=document.querySelectorAll('a[href*="slot="]').length;
    return JSON.stringify({containers:conts,strayAnchors:stray},null,1);`;
  const r = sh('node', [L.DOOR, '-e', js, '--wc', '2']);
  out((r.stdout || '') + (r.stderr || ''));
}

// Generate an image through the bridge and print the final media url (what the app inlines).
async function gen(prompt) {
  if (!prompt) { out('usage: t gen "<prompt>"'); process.exit(1); }
  const body = JSON.stringify({
    model: 'gpt-6-astra', stream: true, max_tokens: 4096,
    messages: [{ role: 'user', content: `Generate an image: ${prompt}` }],
  });
  const resp = await fetch(`${BRIDGE_URL}/v1/messages`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' }, body,
  });
  if (!resp.ok) { out(`bridge ${resp.status}: ${await resp.text()}`); process.exit(1); }
  let finalUrl = null, text = '';
  const reader = resp.body.getReader(), dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let i; while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      let ev; try { ev = JSON.parse(line.slice(5)); } catch { continue; }
      const t = ev.delta?.text || '';
      if (t) text += t;
      const m = t.match(/\/media\/[0-9a-f]+\?[^)\s]*final=1/);
      if (m) finalUrl = BRIDGE_URL + m[0].split('?')[0];
    }
  }
  if (finalUrl) out('final image: ' + finalUrl);
  else out('no image in reply. text was:\n' + text.slice(0, 500));
}

function bridgePid() {
  const ps = `Get-CimInstance Win32_Process -Filter "Name='pythonw.exe' OR Name='python.exe'" | ? { $_.CommandLine -like '*claude_bridge.py*' } | % ProcessId`;
  const r = sh('powershell', ['-NoProfile', '-Command', ps], { timeout: 30000 });
  return (r.stdout || '').trim().split(/\s+/).filter(Boolean).map(Number);
}

async function bridge(sub) {
  if (sub === 'status') {
    const pids = bridgePid();
    try { const r = await fetch(BRIDGE_URL + '/v1/messages/count_tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"model":"gpt-6-astra","messages":[]}' });
      out(`bridge up on :8113 (pid ${pids.join(',') || '?'}), count_tokens -> ${r.status}`); }
    catch (e) { out(`bridge NOT reachable on :8113 (pids found: ${pids.join(',') || 'none'}) — ${e.message}`); }
    return;
  }
  if (sub === 'selftest') {
    const r = sh(PYW_EXE, [BRIDGE, '--selftest'], { stdio: 'inherit' });
    process.exit(r.status || 0);
  }
  if (sub === 'restart') {
    const pids = bridgePid();
    for (const pid of pids) sh('powershell', ['-NoProfile', '-Command', `Stop-Process -Id ${pid} -Force`]);
    out(`killed: ${pids.join(',') || 'none'}`);
    const st = sh(PYW_EXE, [BRIDGE, '--selftest']);          // fail fast before relaunch
    if (st.status) { out('selftest FAILED, not relaunching:\n' + (st.stdout || '') + (st.stderr || '')); process.exit(1); }
    sh('powershell', ['-NoProfile', '-Command',
      `Start-Process -FilePath '${PY}' -ArgumentList '"${BRIDGE.replace(/'/g, "''")}"' -WindowStyle Hidden`]);
    await L.sleep(1500);
    await bridge('status');
    return;
  }
  out('usage: t bridge status|restart|selftest');
}

(async () => {
  switch (cmd) {
    case 'arm': await arm(); break;
    case 'plugins': await listPlugins(); break;
    case 'plugin': await pluginCmd(rest); break;
    case 'eval': doorEval(rest); break;
    case 'dom': await dom(); break;
    case 'gen': await gen(rest.join(' ')); break;
    case 'bridge': await bridge(rest[0]); break;
    default:
      out('commands: arm | plugins | plugin <Name> on|off|toggle|status|reload | eval <args> | dom | gen "<prompt>" | bridge status|restart|selftest');
  }
})().catch(e => { out('ERR ' + (e.stack || e.message)); process.exit(1); });
