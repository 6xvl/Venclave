const { definePlugin } = require('../../_api');
const { find } = require('./settings');
const { block, page } = require('./block');

let active = null;

// Not DISABLE_TELEMETRY or CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: with those, a session can't start Remote Control
// ("Remote Control initialization failed").
const ENV = {
  DISABLE_ERROR_REPORTING: '1',
};
// Claude loads its code while plugins start, so the settings are looked for again for a while before it counts as failed.
const TRIES = 15;

async function errorReportsOff(ctx, st) {
  if (st.finding || !st.tries) return;
  st.finding = true;
  try {
    st.settings = st.settings || await find(require('../Claude/App/modules').required());
    if (active !== st) return;
    // Claude builds its settings anew at times, so the timer runs this again.
    const { telemetry } = st.settings();
    if (telemetry.disableEssential) return;
    telemetry.disableEssential = true;
    st.changed = telemetry;
  } catch (e) {
    if (--st.tries || active !== st) return;
    const failed = "Claude's error reports may still be on. Their setting could not be changed: " + e.message;
    plugin.warning = [plugin.warning, failed].filter(Boolean).join(' ');
    ctx.log(failed);
  } finally { st.finding = false; }
}

async function giveBack(ctx, st) {
  const electron = ctx.electron;
  const { crashReporter } = electron;

  if (st.changed) { st.changed.disableEssential = false; st.changed = null; }

  if (st.blockRestore) { st.blockRestore(); st.blockRestore = null; }

  for (const wc of electron.webContents.getAllWebContents()) {
    const js = `(function(){try{var r=window.DD_RUM;if(r&&typeof r.setTrackingConsent==='function'){r.setTrackingConsent('granted');}return true;}catch(e){return false;}})();${page(false)}`;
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

const plugin = module.exports = definePlugin({
  name: 'NoTrace',
  description: 'Turns off Claude telemetry at app level: error reports, usage data, Sentry egress, crash upload, RUM consent, Claude Code child env, and privacy-sensitive requests. While NoTrace is on, Claude\'s device check is always blocked. Claude Code\'s own usage data is not stopped, because Remote Control needs it.',
  defaultEnabled: true,
  async start(ctx) {
    if (active) return;
    // A give-back under way ends first, or what it has not restored yet would be saved as the original.
    await globalThis.__venclaveNoTrace?.giving;
    const electron = ctx.electron;
    const { app, webContents, crashReporter } = electron;
    // st lives on globalThis until everything is given back, so a restart keeps what was there before the first start.
    const st = globalThis.__venclaveNoTrace || (globalThis.__venclaveNoTrace = {
      sentrySet: false,
      sentryPrev: undefined,
      crashPrev: undefined,
      envPrev: null,
    });
    clearTimeout(st.giveBack);
    Object.assign(st, { tries: TRIES, finding: false, wcs: new Map(), onWcCreated: null, rumTimer: null });
    if (st.blockRestore) st.blockRestore();   // an older version of this plugin may have put it there
    st.blockRestore = block(electron.net);
    plugin.warning = st.blockRestore ? null : 'Could not block Claude\'s usage data and device check.';

    const inject = (wc, consent) => {
      const js = `(function(){try{var r=window.DD_RUM;if(r&&typeof r.setTrackingConsent==='function'){r.setTrackingConsent(${JSON.stringify(consent)});return true;}return false;}catch(e){return false;}})();${page(true)}`;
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
      if (active !== st) return;
      execAll('not-granted');
      errorReportsOff(ctx, st);
    }, 2000);
    if (st.rumTimer.unref) st.rumTimer.unref();
    execAll('not-granted');
    await errorReportsOff(ctx, st);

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
      errorReportsOff: !!active && !!active.changed && active.changed.disableEssential === true,
      pagesTracked: active ? active.wcs.size : 0,
    };
  },
});
