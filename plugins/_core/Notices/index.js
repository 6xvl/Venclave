// Shows the notices of queue.js in the Claude window that is in front. page.js draws them; it is in the page only while
// there is one. Nothing is asked again and again: a drawing's promise gives back what the person did with it.
const fs = require('fs');
const path = require('path');
const { definePlugin } = require('../../_api');
const queue = require('./queue');

const SMALL = '(max-width:499px),(max-height:399px)';   // Claude's small windows
const LEAVE = 'window.__VenclaveNotices && window.__VenclaveNotices.leave();0';
let active = null;

function isPage(wc) { try { return !wc.isDestroyed() && /^https:\/\/claude\.ai\//.test(wc.getURL()); } catch (e) { return false; } }
async function run(wc, code) { try { return isPage(wc) ? await wc.executeJavaScript(code) : null; } catch (e) { return null; } }

async function front(st) {
  const pages = [...st.pages].filter(([wc]) => isPage(wc)).sort((a, b) => b[1].seen - a[1].seen).map(([wc]) => wc);
  if (pages.length > 1) for (const wc of pages) if (await run(wc, `!matchMedia('${SMALL}').matches`)) return wc;
  return pages[0];
}

async function draw(st) {
  const turn = ++st.turn, old = () => active !== st || turn !== st.turn;
  const list = queue.visible(), at = list.length ? await front(st) : null;
  if (old()) return;
  if (st.at && st.at !== at) run(st.at, LEAVE);
  st.at = at;
  if (!at) return;
  const show = `window.__VenclaveNotices ? window.__VenclaveNotices.show(${JSON.stringify(list)}) : 'missing'`;
  let said = await run(at, show);
  if (said === 'missing' && !old()) said = await run(at, st.script + ';' + show);
  if (said) queue.answer(said.id, said.button);
}

module.exports = definePlugin({
  name: 'Notices',
  description: 'Notes, questions and problems beside the chat, from plugins and from Venclave.',
  defaultEnabled: true,
  start(ctx) {
    const { app, webContents } = ctx.electron;
    const files = ['../motion.js', '../../PluginsV2/mark.js', 'page.js'].map(f => fs.readFileSync(path.join(ctx.pluginDir, f), 'utf8'));
    const st = { app, pages: new Map(), focus: 0, at: null, turn: 0, soon: null, script: `(function (SMALL) {${files.join('\n')}\n})('${SMALL}')` };
    const soon = () => { if (!st.soon) st.soon = setTimeout(() => { st.soon = null; draw(st); }, 20); };   // one drawing for many calls
    const track = wc => {
      if (st.pages.has(wc)) return;
      const page = { seen: wc.isFocused && wc.isFocused() ? ++st.focus : 0 };
      page.on = {
        'dom-ready': soon, 'did-finish-load': soon,
        focus: () => { page.seen = ++st.focus; soon(); },
        destroyed: () => { st.pages.delete(wc); soon(); },
      };
      for (const [event, fn] of Object.entries(page.on)) wc.on(event, fn);
      st.pages.set(wc, page);
    };
    st.made = (_e, wc) => track(wc);
    app.on('web-contents-created', st.made);
    webContents.getAllWebContents().forEach(track);
    active = st;
    queue.watch(soon);
    soon();
  },
  ask(text, slot, answered) {
    if (!active || ![...active.pages.keys()].some(isPage)) return false;
    queue.show({ type: 'question', title: 'Venclave change requested by chat', text, buttons: ['Allow', 'Not now'] }, { slot, answered });
    return true;
  },
  dismiss: queue.drop,
  stop() {
    const st = active;
    active = null;
    if (!st) return;
    queue.watch(() => {});
    clearTimeout(st.soon);
    st.app.removeListener('web-contents-created', st.made);
    for (const [wc, { on }] of st.pages) for (const [event, fn] of Object.entries(on)) { try { wc.removeListener(event, fn); } catch (e) {} }
    if (st.at) run(st.at, LEAVE);
  },
});
