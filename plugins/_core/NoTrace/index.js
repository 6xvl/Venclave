const { definePlugin } = require('../../_api');

let active = null;

// Not DISABLE_TELEMETRY or CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: with those, a session can't start Remote Control
// ("Remote Control initialization failed").
const ENV = {
  DISABLE_ERROR_REPORTING: '1',
};
function callCfgFlags(cp, root, node, e, n) {
  const cfgflags = root + '\\tools\\cfgflags.js';
  let opened = false;
  try {
    const insp = process.getBuiltinModule('inspector');
    if (!insp.url()) { insp.open(9231, '127.0.0.1', false); opened = true; }
  } catch (e) {}
  const close = () => {
    if (!opened) return;
    try { process.getBuiltinModule('inspector').close(); } catch (e) {}
  };
  return new Promise((resolve, reject) => {
    const start = () => {
      cp.execFile(node, [cfgflags, 'set', String(e), String(n)], { timeout: 20000, windowsHide: true, encoding: 'utf8' },
        (err, stdout, stderr) => {
          close();
          if (err) return reject(new Error((stderr || err.message || String(err)).trim()));
          try { resolve(JSON.parse(String(stdout).trim())); }
          catch (e) { reject(new Error('cfgflags output: ' + stdout)); }
        });
    };
    if (opened) setTimeout(start, 80); else start();
  });
}

function blockPrivacyRequests(ctx) {
  const net = ctx.electron && ctx.electron.net;
  if (!net || typeof net.fetch !== 'function') return null;
  const original = net.fetch;
  let blocking = true;
  const wrapped = function fetch(input, init) {
    if (blocking) {
      const url = typeof input === 'string' ? input
        : (input && (input.url || input.href)) || String(input || '');
      if (/device[_-]?check/i.test(url)) {
        try {
          if (typeof globalThis.__venclaveNetworkLog === 'function') {
            globalThis.__venclaveNetworkLog({ method: String((init && init.method) || (input && input.method) || 'POST').toUpperCase(), url, status: 403, blocked: true });
          }
        } catch (e) {}
        if (typeof Response === 'function') return Promise.resolve(new Response('', { status: 403, statusText: 'Blocked' }));
        return Promise.reject(new Error('Venclave: request blocked'));
      }
    }
    return original.apply(this, arguments);
  };
  try {
    net.fetch = wrapped;
    if (net.fetch !== wrapped) return null;
  } catch (e) {
    return null;
  }
  return () => {
    blocking = false;
    try { if (net.fetch === wrapped) net.fetch = original; } catch (e) {}
  };
}

async function giveBack(ctx, st) {
  const cp = process.mainModule.require('child_process');
  const electron = ctx.electron;
  const { crashReporter } = electron;

  if (st.cfgApplied && st.cfgPrev) {
    try { await callCfgFlags(cp, ctx.root, ctx.nodePath, st.cfgPrev.essential === true, st.cfgPrev.nonessential === true); }
    catch (e) { ctx.log('cfgflags restore failed: ' + e.message); }
  }
  st.cfgApplied = false;

  if (st.blockRestore) { st.blockRestore(); st.blockRestore = null; }

  for (const wc of electron.webContents.getAllWebContents()) {
    const js = `(function(){try{var r=window.DD_RUM;if(r&&typeof r.setTrackingConsent==='function'){r.setTrackingConsent('granted');}return true;}catch(e){return false;}})()`;
    try { if (!wc.isDestroyed()) { const p = wc.executeJavaScript(js, true); if (p && p.catch) p.catch(() => {}); } } catch (e) {}
  }
  if (st.sentrySet) {
    globalThis.__sentryEgressClientOff = st.sentryPrev;
    st.sentryPrev = undefined;
    st.sentrySet = false;
  }
  try {
    if (st.crashPrev !== undefined) { crashReporter.setUploadToServer(st.crashPrev); st.crashPrev = undefined; }
  } catch (e) {}
  if (st.envPrev) {
    for (const [k, v] of Object.entries(st.envPrev)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    st.envPrev = null;
  }
  ctx.log('disabled');
}

module.exports = definePlugin({
  name: 'NoTrace',
  description: 'Turns off Claude telemetry at app level: consent flags, Sentry egress, crash upload, RUM consent, Claude Code child env, and privacy-sensitive requests. While NoTrace is on, Claude\'s device check is always blocked.',
  defaultEnabled: true,
  async start(ctx) {
    if (active) return;
    // A give-back under way ends first, or what it has not restored yet would be saved as the original.
    await globalThis.__venclaveNoTrace?.giving;
    const cp = process.mainModule.require('child_process');
    const electron = ctx.electron;
    const { app, webContents, crashReporter } = electron;
    // st lives on globalThis until everything is given back, so a restart keeps what was there before the first start.
    const st = globalThis.__venclaveNoTrace || (globalThis.__venclaveNoTrace = {
      cfgPrev: undefined,
      cfgApplied: false,
      sentrySet: false,
      sentryPrev: undefined,
      crashPrev: undefined,
      envPrev: null,
    });
    clearTimeout(st.giveBack);
    Object.assign(st, { cfgNow: null, wcs: new Map(), onWcCreated: null, rumTimer: null });
    if (!st.blockRestore) st.blockRestore = blockPrivacyRequests(ctx);

    const inject = (wc, consent) => {
      const js = `(function(){try{var r=window.DD_RUM;if(r&&typeof r.setTrackingConsent==='function'){r.setTrackingConsent(${JSON.stringify(consent)});return true;}return false;}catch(e){return false;}})()`;
      try { if (!wc.isDestroyed()) { const p = wc.executeJavaScript(js, true); if (p && p.catch) p.catch(() => {}); } } catch (e) {}
    };
    const execAll = consent => {
      for (const wc of webContents.getAllWebContents()) inject(wc, consent);
    };
    const trackWc = wc => {
      if (!wc || st.wcs.has(wc)) return;
      const onLoad = () => { if (active === st) inject(wc, 'not-granted'); };
      for (const ev of ['dom-ready', 'did-finish-load', 'did-navigate-in-page']) wc.on(ev, onLoad);
      wc.once('destroyed', () => { st.wcs.delete(wc); });
      st.wcs.set(wc, onLoad);
      inject(wc, 'not-granted');
    };
    st._detach = () => {
      if (st.onWcCreated) { app.removeListener('web-contents-created', st.onWcCreated); st.onWcCreated = null; }
      if (st.rumTimer) { clearInterval(st.rumTimer); st.rumTimer = null; }
      for (const [wc, onLoad] of st.wcs) {
        try { for (const ev of ['dom-ready', 'did-finish-load', 'did-navigate-in-page']) wc.removeListener(ev, onLoad); } catch (e) {}
      }
      st.wcs.clear();
    };

    active = st;

    if (!st.sentrySet) { st.sentryPrev = globalThis.__sentryEgressClientOff; st.sentrySet = true; }
    globalThis.__sentryEgressClientOff = true;

    try {
      if (st.crashPrev === undefined) st.crashPrev = crashReporter.getUploadToServer();
      crashReporter.setUploadToServer(false);
    } catch (e) {}

    if (!st.envPrev) {
      st.envPrev = {};
      for (const k of Object.keys(ENV)) st.envPrev[k] = process.env[k];
    }
    for (const [k, v] of Object.entries(ENV)) process.env[k] = v;

    st.onWcCreated = (_e, wc) => { if (active === st) trackWc(wc); };
    app.on('web-contents-created', st.onWcCreated);
    for (const wc of webContents.getAllWebContents()) trackWc(wc);
    st.rumTimer = setInterval(() => {
      if (active === st) for (const wc of webContents.getAllWebContents()) inject(wc, 'not-granted');
    }, 2000);
    if (st.rumTimer.unref) st.rumTimer.unref();
    execAll('not-granted');
    try {
      const was = await callCfgFlags(cp, ctx.root, ctx.nodePath, true, true);
      st.cfgPrev = st.cfgPrev || was;
      st.cfgNow = { essential: true, nonessential: true };
      st.cfgApplied = true;
    } catch (e) {
      ctx.log('cfgflags enable failed: ' + e.message);
    }

    ctx.log(st.blockRestore ? 'enabled; privacy requests blocked' : 'enabled; privacy request block unavailable');
  },
  async stop(ctx) {
    if (!active) return;
    const st = active;
    active = null;
    st._detach();
    // The host restarts a plugin without letting a timer run in between, so start cancels this.
    st.giveBack = setTimeout(() => {
      st.giving = giveBack(ctx, st).catch(e => ctx.log('restore failed: ' + e.message)).then(() => { delete globalThis.__venclaveNoTrace; });
    }, 0);
  },
  status() {
    let crashUpload = null;
    try { crashUpload = process.mainModule.require('electron').crashReporter.getUploadToServer(); } catch (e) {}
    const env = {};
    for (const k of Object.keys(ENV)) env[k] = process.env[k] === '1';
    return {
      enabled: !!active,
      sentryEgressOff: globalThis.__sentryEgressClientOff === true,
      crashUpload,
      env,
      privacyRequestsBlocked: !!active && !!active.blockRestore,
      telemetryFlags: active && active.cfgApplied ? active.cfgNow : null,
      pagesTracked: active ? active.wcs.size : 0,
    };
  },
});
