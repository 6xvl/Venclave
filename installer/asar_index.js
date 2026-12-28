'use strict';

const fs = require('fs');
const path = require('path');
const { app, webContents } = require('electron');

const root = path.join(process.env.APPDATA || '', 'Venclave');
const logPath = path.join(root, 'loader', 'stub.log');

function log(message) {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, `${new Date().toISOString()} ${message}\n`);
  } catch {}
}

const base = path.dirname(require.main.filename);
let originalPath = '';
let pkg = null;
for (const candidate of [path.join(base, '..', '_app'), path.join(base, '..', '_app.asar')]) {
  try {
    const candidatePkg = require(path.join(candidate, 'package.json'));
    if (candidatePkg && candidatePkg.main && fs.existsSync(path.join(candidate, candidatePkg.main))) {
      originalPath = candidate;
      pkg = candidatePkg;
      break;
    }
  } catch {}
}
if (!originalPath) throw new Error('Venclave: original Claude files are missing');
log(`loading original main from ${originalPath}`);
require.main.filename = path.join(originalPath, pkg.main);
if (typeof app.setAppPath === 'function') app.setAppPath(originalPath);

log(`loading original main ${pkg.main}`);
require(require.main.filename);
log('original main loaded');

let booted = false;
function bootPlugins() {
  if (booted) return;
  booted = true;
  try {
    const source = fs.readFileSync(path.join(root, 'tools', 'plugin-host.js'), 'utf8');
    const run = new Function('require', '__venclaveRoot', source);
    Promise.resolve(run(require, root)).then(() => log('plugin host loaded'), error => log(`plugin host failed: ${error && error.stack || error}`));
  } catch (error) {
    log(`plugin host boot failed: ${error && error.stack || error}`);
  }
}

let checks = 0;
let pageSeenAt = 0;
const timer = setInterval(() => {
  checks++;
  try {
    const hasPage = webContents.getAllWebContents().some(wc => {
      try { return !wc.isDestroyed() && /^https:\/\/claude\.ai\//.test(wc.getURL()); } catch { return false; }
    });
    if (hasPage) {
      if (!pageSeenAt) pageSeenAt = Date.now();
      if (Date.now() - pageSeenAt >= 5000) {
        clearInterval(timer);
        bootPlugins();
      }
    } else if (checks >= 120) {
      clearInterval(timer);
      log('no claude.ai page after 60 s; booting plugins anyway');
      bootPlugins();
    }
  } catch (error) {
    log(`page wait failed: ${error && error.stack || error}`);
  }
}, 500);
if (timer.unref) timer.unref();
