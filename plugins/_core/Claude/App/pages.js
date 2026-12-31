const { listen: reports, owned } = require('../report');

function claude(wc) {
  try { return !wc.isDestroyed() && new URL(wc.getURL()).origin === 'https://claude.ai'; } catch { return false; }
}

function run(wc, code, gesture = true) {
  if (!claude(wc)) return Promise.reject(new Error('no page'));
  return Promise.resolve(execute(wc, code, gesture));
}

async function install(ctx, wc, script, signal, send = run) {
  await run(wc, owned(ctx, script));
  if (!signal.aborted) reports(ctx, code => signal.aborted ? undefined : send(wc, code));
}

function windows(ctx, load, leave, error = () => {}) {
  const { app, webContents } = ctx.electron, pages = new Map();
  const track = wc => {
    if (pages.has(wc)) return;
    const ready = async () => {
      page.loop?.abort();
      if (!claude(wc)) return;
      const { signal } = page.loop = new AbortController();
      try { await load(wc, signal, page); } catch (e) { if (!signal.aborted) error(e); }
    };
    const gone = () => { page.loop?.abort(); pages.delete(wc); };
    const page = { ready, gone };
    pages.set(wc, page);
    wc.on('dom-ready', ready);
    wc.on('destroyed', gone);
    ready();
  };
  const made = (_e, wc) => track(wc);
  app.on('web-contents-created', made);
  webContents.getAllWebContents().forEach(track);
  function stop() {
    app.removeListener('web-contents-created', made);
    for (const [wc, { ready, gone }] of pages) {
      gone();
      if (wc.isDestroyed()) continue;
      wc.removeListener('dom-ready', ready);
      wc.removeListener('destroyed', gone);
      if (claude(wc)) Promise.resolve(leave(wc)).catch(error);
    }
  }
  return { pages, stop };
}

function onPages(ctx, script, name, asked, ready = () => '0') {
  const send = (wc, code) => run(wc, `window.${name} ? ${code} : undefined`);
  const { pages, stop } = windows(ctx, async (wc, signal) => {
    await install(ctx, wc, `(function(){${script}\n})();0`, signal, send);
    if (!signal.aborted) await send(wc, ready(wc));
    while (!signal.aborted) {
      const command = await send(wc, `window.${name}.next()`);
      if (!command || signal.aborted) return;
      const answer = await asked(command, wc);
      if (answer && !signal.aborted) await send(wc, answer);
    }
  }, wc => send(wc, `window.${name}.leave()`).catch(() => {}), e => {
    if (!/no page|destroyed/i.test(e.message)) ctx.log(`${name}: ${e.message}`);
  });
  return {
    all: code => { for (const wc of pages.keys()) send(wc, typeof code === 'function' ? code(wc) : code).catch(() => {}); },
    one: code => { const all = [...pages.keys()].filter(claude), front = all.find(wc => { try { return wc.isFocused(); } catch { return false; } }) || all[0]; return front ? send(front, code).catch(() => undefined) : Promise.resolve(); },
    leave: stop,
  };
}
function isClaudePage(wc) {
  try { return !wc.isDestroyed() && /^https:\/\/claude\.ai\//.test(wc.getURL()); } catch (e) { return false; }
}

function execute(wc, code, gesture) { return gesture ? wc.executeJavaScript(code, true) : wc.executeJavaScript(code); }
function firstPage(electron) { return electron.webContents.getAllWebContents().find(w => w.getURL().startsWith('https://claude.ai/')); }
module.exports = { firstPage, execute, isClaudePage, windows, run, install, onPages };
