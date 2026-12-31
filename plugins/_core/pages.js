// A script in each of Claude's windows, for as long as a plugin runs. In the page it sets `window[name]` with
//   next()   a promise of the next thing the person asked for      leave()  takes everything away again
// onPages(ctx, script, name, asked, ready) gives
//   all(code)  runs in every window, `code` may be a function of the window     one(code)  in the one in front, else the first; its value, or undefined
// `asked(command)` may give code that answers in the window that asked. `ready()` gives code for a window that has just loaded.
const { listen: reports } = require('./Claude/report');
function onPages(ctx, script, name, asked, ready = () => '0') {
  const { app, webContents } = ctx.electron, pages = new Map();
  const claude = wc => { try { return !wc.isDestroyed() && new URL(wc.getURL()).origin === 'https://claude.ai'; } catch { return false; } };
  const run = (wc, code) => claude(wc) ? Promise.resolve(wc.executeJavaScript(`window.${name} ? ${code} : undefined`, true)) : Promise.reject(new Error('no page'));
  let over = false;
  const listen = async (wc, turn) => {
    while (!over && pages.get(wc)?.turn === turn) {
      const command = await run(wc, `window.${name}.next()`);
      if (!command || over) return;
      const answer = await asked(command, wc);
      if (answer && !over) await run(wc, answer);
    }
  };
  const track = wc => {
    const page = { turn: 0 };
    page.ready = () => {
      if (over || !claude(wc)) return;
      const turn = ++page.turn;
      wc.executeJavaScript(`(function(){${script}\n})();0`, true).then(() => { reports(ctx, code => run(wc, code)); return run(wc, ready(wc)); }).then(() => listen(wc, turn)).catch(e => { if (!over && !/no page|destroyed/i.test(e.message)) ctx.log(`${name}: ${e.message}`); });
    };
    page.gone = () => pages.delete(wc);
    pages.set(wc, page);
    wc.on('dom-ready', page.ready);
    wc.once('destroyed', page.gone);
    page.ready();
  };
  const made = (_e, wc) => track(wc);
  app.on('web-contents-created', made);
  webContents.getAllWebContents().forEach(track);
  return {
    all: code => { for (const wc of pages.keys()) run(wc, typeof code === 'function' ? code(wc) : code).catch(() => {}); },
    one: code => { const all = [...pages.keys()].filter(claude), front = all.find(wc => { try { return wc.isFocused(); } catch { return false; } }) || all[0]; return front ? run(front, code).catch(() => undefined) : Promise.resolve(); },
    leave() {
      over = true; app.removeListener('web-contents-created', made);
      for (const [wc, page] of pages) { if (wc.isDestroyed()) continue; wc.removeListener('dom-ready', page.ready); wc.removeListener('destroyed', page.gone); run(wc, `window.${name}.leave()`).catch(() => {}); }
    },
  };
}
module.exports = { onPages };
