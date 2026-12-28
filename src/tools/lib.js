// Developer door/inspector plumbing for t.js (interactive inspection).
// The installer does not use this path; app.asar loads plugin-host.js directly.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const HOOK = path.join(ROOT, 'hook');
const DOOR = path.join(ROOT, 'door.js');
const PLUGIN_HOST = path.join(ROOT, 'tools', 'plugin-host.js');
const NATIVE = path.join(HOOK, 'VenclaveDoor.exe');
const INSPECTOR_DLL = path.join(HOOK, 'dist', 'inspector64.dll');
const NODE = process.execPath;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const run = (cmd, args, timeout = 180000) =>
  execFileSync(cmd, args, { encoding: 'utf8', timeout, windowsHide: true }).trim();

// { pid, started } of the Claude app, or null.
function mainProcess() {
  const ps = `Get-CimInstance Win32_Process -Filter "Name='claude.exe'" | ? { $_.CommandLine -like '*WindowsApps*' -and $_.CommandLine -notlike '*--type=*' } | % { "$($_.ProcessId) $($_.CreationDate.Ticks)" }`;
  const out = run('powershell', ['-NoProfile', '-Command', ps], 30000);
  const [pid, started] = out.split(/\s+/);
  return pid ? { pid: +pid, started } : null;
}
const mainPid = () => (mainProcess() || {}).pid || null;

async function inspectorUp() {
  try { return (await (await fetch('http://127.0.0.1:9231/json/list')).json()).length > 0; }
  catch { return false; }
}

// Inject the native door and open the inspector on :9231 if it isn't already listening.
// log(msg) sink lets the caller route to a file (loader) or stdout (t.js). Throws on failure.
async function ensureInspector(log = () => {}, pid = mainPid()) {
  if (await inspectorUp()) return 'already up';
  if (!pid) throw new Error('no Claude main process found');
  let injected = false;
  for (let i = 0; i < 10 && !injected; i++) {   // the door needs the app window; early in startup it isn't there yet
    try { const out = run(NATIVE, ['inject', HOOK, String(pid)], 40000); log('door: ' + out.split('\n')[0]); injected = out.includes('OK'); }
    catch (e) { log(`inject try ${i + 1}: ${String(e.message).split('\n')[0]}`); }
    if (!injected) await sleep(5000);
  }
  if (!injected) throw new Error('native door never answered');
  log('inspector: ' + run(NATIVE, ['load', HOOK, INSPECTOR_DLL], 30000));
  for (let i = 0; i < 120 && !(await inspectorUp()); i++) await sleep(1000);
  if (!(await inspectorUp())) throw new Error('inspector did not open within 120 s');
  return 'armed';
}

// Sync enabled plugins from plugins.json in the main process via door.js. Inspector must be up.
function runPlugins(log = () => {}) {
  try { log('plugins: ' + run(NODE, [DOOR, PLUGIN_HOST, '--main'], 60000)); return true; }
  catch (e) { log('plugins: FAILED ' + String(e.stdout || e.message).split('\n')[0]); return false; }
}

function closeInspector(log = () => {}) {
  log('inspector: ' + run(NODE, [DOOR, '-e', "process.getBuiltinModule('inspector').close(); return 'closed'", '--main'], 30000));
}

module.exports = { ROOT, HOOK, DOOR, PLUGIN_HOST, NATIVE, INSPECTOR_DLL, NODE, run, sleep, mainPid, mainProcess, inspectorUp, ensureInspector, runPlugins, closeInspector };
