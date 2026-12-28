// Claude's window holds on to memory it no longer needs: seen at 1137 MB, and 686 after a cleanup. This asks for that
// cleanup when the window has grown. It stops the window for about 0.15 s, so only while nobody uses the PC
// and nothing is heard from Claude.
const { definePlugin } = require('../_api');

const EVERY = 30 * 1000, AWAY = 20, PATIENCE = 15 * 1000, PAUSE = 10 * 60 * 1000;   // AWAY: seconds without mouse and keyboard
let active = null;

module.exports = definePlugin({
  name: 'WindowClean',
  description: "Gives back memory that Claude's window no longer needs, while you are not at the mouse or keyboard.",
  defaultEnabled: true,
  settings: { grown: { type: 'number', label: 'Clean up after it grew by (MB)', min: 50, max: 1000, step: 50, default: 100 } },
  async start(ctx) {
    const me = active = {}, { webContents, app, powerMonitor } = ctx.electron;
    const grown = await ctx.venclave.setting('grown');
    if (active !== me) return;
    if (!(grown > 0)) throw new Error('the setting could not be read');
    const lowest = new Map(), rest = new Map();   // by process: its smallest size since the last cleanup, and until when it is left alone
    const size = pid => { const p = app.getAppMetrics().find(x => x.pid === pid); return p ? p.memory.privateBytes / 1024 : 0; };

    async function clean(w) {
      const d = w.debugger;
      if (d.isAttached()) return false;   // someone else is looking at the page
      let ours = true, late;
      const lost = () => { ours = false; };
      d.attach('1.3');
      d.once('detach', lost);
      me.letGo = () => { if (ours && !w.isDestroyed()) try { d.detach(); } catch (e) { /* already gone */ } };
      try {
        await Promise.race([d.sendCommand('HeapProfiler.collectGarbage'), new Promise((_, no) => { late = setTimeout(() => no(new Error('the window did not answer')), PATIENCE); })]);
        return true;
      } finally { clearTimeout(late); d.removeListener('detach', lost); me.letGo(); me.letGo = null; }
    }

    // One window at a time: by the next look the user can be back.
    async function look() {
      if (me.busy || powerMonitor.getSystemIdleTime() < AWAY) return;
      me.busy = true;
      let pid;
      try {
        const all = webContents.getAllWebContents().filter(x => !x.isDestroyed());
        if (all.some(x => x.isCurrentlyAudible())) return;
        // Pages can share a process, and one cleanup does for all of them.
        const pages = new Map(all.filter(x => /^https:\/\/claude\.ai\//.test(x.getURL())).map(x => [x.getOSProcessId(), x]));
        for (const known of [lowest, rest]) for (const p of known.keys()) if (!pages.has(p)) known.delete(p);
        for (const p of pages.keys()) if (lowest.has(p)) lowest.set(p, Math.min(lowest.get(p), size(p) || Infinity));
        pid = [...pages.keys()].find(p => p && size(p) && !(Date.now() < rest.get(p)) && !(size(p) < lowest.get(p) + grown));
        if (!pid) return;
        const before = size(pid);
        if (!await clean(pages.get(pid))) return;
        await new Promise(r => setTimeout(r, 3000));   // Windows gets it back a moment later
        const after = size(pid);
        if (after) lowest.set(pid, after);
        ctx.log(`cleaned up: ${Math.round(before)} -> ${Math.round(after)} MB`);
      } catch (e) {
        if (pid) rest.set(pid, Date.now() + PAUSE);
        ctx.log('not cleaned up: ' + e.message);
      } finally { me.busy = false; }
    }
    me.timer = setInterval(look, EVERY);
  },
  stop() {
    if (active) { clearInterval(active.timer); if (active.letGo) active.letGo(); }
    active = null;
  },
});
