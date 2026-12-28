// Claude starts its PDF add-on once for every chat and once more for itself, and never stops it. With this plugin all of
// them share one, that runs only while a PDF is in use. addon.js points Claude here, door.js answers, server.js runs it.
const os = require('os');
const crypto = require('crypto');
const { definePlugin } = require('../_api');
const { Server } = require('./server');
const { open } = require('./door');
const addon = require('./addon');

const IDLE = 5 * 60 * 1000, AGAIN = 60 * 1000;
const CHATS = Symbol.for('venclave.pdf.chats');   // stays when this plugin is loaded anew
let active = null;

module.exports = definePlugin({
  name: 'PdfOnDemand',
  description: 'The PDF add-on runs once for all chats, and only while a PDF is in use. Saves about 200 MB per chat.',
  defaultEnabled: true,
  async start(ctx) {
    const st = active = {}, local = process.env.LOCALAPPDATA, home = os.homedir(), log = ctx.log || (() => {});
    const kept = { key: crypto.randomBytes(24).toString('hex'), port: 0, own: {}, ...(await ctx.venclave.get('kept')) };
    const program = () => addon.program(local, ctx.nodePath || 'node');
    const known = () => {
      const { version } = program();
      if (kept.version !== version) {
        Object.assign(kept, { version, known: {} });
        st.server.stop();   // the old one would give its own answers for the new one
      }
      return kept.known;
    };
    const save = () => ctx.venclave.set('kept', kept).catch(e => log('not saved: ' + e.message));
    const sessions = globalThis[CHATS] = globalThis[CHATS] || new Map();
    st.server = new Server({ command: () => program().run, idle: IDLE, log, roots: () => {
      const all = new Map();
      for (const s of sessions.values()) for (const r of s.roots || []) if (r && typeof r.uri === 'string') all.set(r.uri, r);
      return [...all.values()];
    } });
    const door = port => open({ port, key: kept.key, server: st.server, known, learned: save, sessions, away: IDLE, log });
    // The same place every time, for the chats that are open already.
    st.web = await door(kept.port).catch(() => door(0));
    if (active !== st) return st.web.close();
    kept.port = st.web.address().port;
    const url = `http://127.0.0.1:${kept.port}/mcp`, entry = { type: 'http', url, headers: { Authorization: 'Bearer ' + kept.key } };
    // Claude writes them again when it updates its add-ons.
    const point = () => { if (addon.point(addon.files(home, local), kept.own, entry, log)) save(); };
    point();
    await save();
    st.timer = setInterval(point, AGAIN);
    st.back = () => addon.restore(addon.files(home, local), kept.own, entry, log);
  },
  stop() {
    const st = active;
    active = null;
    if (!st) return;
    clearInterval(st.timer);
    if (st.back) st.back();
    if (st.web) { st.web.close(); st.web.closeAllConnections(); }
    if (st.server) st.server.stop();
  },
});
