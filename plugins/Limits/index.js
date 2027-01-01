// The limits of all AIs in one popup. rows.js sorts the numbers, page.js shows them, tree.js draws the branch.
const fs = require('node:fs'), path = require('node:path');
const { definePlugin } = require('../_api');
const { manager } = require('../_core/Claude/App/chats');
const { onPages } = require('../_core/Claude/App/pages');
const { carried, rowsOf } = require('./rows');
const logoFor = require('../_core/logos');
const limits = require('../_core/ai-limits');
let leave;

const logo = (id, name) => { const uri = logoFor(id, name)?.uri; return uri ? `url("${uri}")` : ''; };
const partsOf = name => { const at = /^([a-z][\w-]*):(.*)/.exec(name ?? ''); return at ? { ai: at[1], model: at[2] } : { ai: 'claude', model: name }; };

module.exports = definePlugin({
  name: 'Limits',
  start(ctx) {
    leave?.();
    const modules = require('../_core/Claude/App/modules')(ctx), file = path.join(ctx.userDir, 'data', 'Limits.json');
    let from = null, providers = () => [], read = async () => [{ id: 'claude', name: 'Claude', windows: [], why: 'unknown' }];
    const ready = () => {   // the router's folder may be loaded after this one, or again
      const it = limits.get();
      if (!it || it === from) return;
      try { providers = it.connected(ctx.userDir); } catch (error) { ctx.log('The other AIs could not be listed: ' + error.message); return; }
      from = it;
      const plan = it.planReader(modules, undefined, ctx);
      read = it.reader(() => it.sources(plan, providers, path.join(ctx.userDir, 'data')), 9000);
    };
    const modelOf = chat => app?.sessions.get(chat)?.model;
    const further = () => providers().filter(p => p.provider === 'claude');
    const shown = new Map();   // chat -> the model it had when the page last heard of it
    let seen = {}, last = null, lastAt = 0, app = null, over = false, pages;
    try { seen = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch {}

    // The engine of a further account tells its limits with its first answer and when they change. So after any other answer
    // the last ones are still right.
    const hear = e => {
      const type = e?.message?.type;
      if (type !== 'rate_limit_event' && type !== 'result') return;
      const id = partsOf(modelOf(e.sessionId)).ai;
      if (!/^claude-\d+$/.test(id)) return;
      const windows = type === 'result' ? !e.message.is_error && seen[id]?.windows : carried(e.message.rate_limit_info);
      if (!windows) return;
      seen = { ...seen, [id]: { at: Date.now(), windows } };
      try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.new', JSON.stringify(seen)); fs.renameSync(file + '.new', file); } catch (error) { ctx.log('The limits could not be saved: ' + error.message); }
      changed();
    };
    const changed = () => pages.all('window.__VenclaveLimits.changed()');
    const look = () => {
      if (!app && (app = manager(modules, ctx))) app.on('event', hear);
      if (![...shown].some(([chat, model]) => modelOf(chat) !== model)) return;   // a chat was given another one
      shown.clear(); changed();
    };
    const timer = setInterval(look, 2000);
    timer.unref();

    const waiting = () => providers().filter(p => p.provider !== 'claude' && p.id !== 'local' && p.model).map(p => ({ id: p.id, name: p.name, kind: p.id === 'deepseek' || p.provider === 'deepseek' ? 'money' : 'subscription', windows: [], reading: true }));
    const answer = (chat, ticket) => {
      ready();
      const { ai: here, model } = partsOf(modelOf(chat));
      shown.set(chat, modelOf(chat));
      return `window.__VenclaveLimits.load(${JSON.stringify({ ticket, here, rows: rowsOf({ accounts: further(), seen, read: last ?? [{ id: 'claude', name: 'Claude', windows: [], reading: true }, ...waiting()], readAt: lastAt, here, model, logo }) })})`;
    };
    const script = ['../_core/Claude/find.js', '../_core/Claude/Page/chatof.js', '../_core/Claude/Page/sidebar.js', '../_core/Claude/Page/ring.js', '../_core/icons.js', '../_core/Claude/Page/messagebox.js', '../_core/motion.js', '../_core/sprites.js', 'tree.js', 'page.js'].map(f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8')).join('\n');
    // { chat, ticket, read }: what is known comes at once, and what has to be asked for when it is there.
    pages = onPages(ctx, script, '__VenclaveLimits', ({ chat, ticket, read: ask }) => {
      ready();
      if (ask) read().then(got => { if (over) return; last = got; lastAt = Date.now(); changed(); }, () => {});
      return answer(chat, ticket);
    });
    look();
    leave = () => { over = true; clearInterval(timer); app?.removeListener('event', hear); pages.leave(); };
  },
  stop() { leave?.(); leave = null; },
});
