// The Venclave entry in Claude's settings and its page. Needs mark.js.
//   __VenclaveTab.show(status, telling)   what Updates and Introduce say
//   __VenclaveTab.next()         a promise of the next thing the person pressed. leave() takes everything out again
//
// Claude's settings are a dialog: a list of rows on the left, or of tabs in a narrow window, and one panel. React draws them
// anew now and then and only ever takes out what it put in. So the entry is one more row at the end, and its page stands beside
// Claude's panel, which is hidden meanwhile. An animation on the search field, which both forms have, tells when a list is
// new: nobody has to watch the page for that.
if (!window.__VenclaveTab) {
  const NAME = 'Venclave', ROW = '[data-testid=settings-nav-row]', TAB = '[role=tablist] [role=tab]', OURS = 'data-venclave-entry', OPEN = 'data-venclave-open';
  const MARKS = ['class', 'aria-current', 'aria-selected', 'data-active'];   // how Claude shows which one is open
  const CSS = `
    @keyframes venclave-settings{to{--venclave-settings:1}}
    [data-settings-search]{animation:venclave-settings 1ms!important}
    [${OPEN}] [data-perf-region=settings_panel]{display:none!important}
    [${OURS}] svg{pointer-events:none}
    #venclave-tab{--t-dim:var(--cds-text-secondary,#ffffff91);--t-line:var(--cds-alpha-1,#ffffff12);--t-accent:var(--cds-fill-accent,#257de0);box-sizing:border-box;flex:1;min-width:0;min-height:0;overflow:hidden auto;scrollbar-gutter:stable;padding:16px;background:var(--cds-surface-2,transparent);border-end-end-radius:inherit;color:var(--cds-text-primary,#ffffffed);font:400 14px/20px var(--cds-font-sans,system-ui,sans-serif)}
    #venclave-tab *{box-sizing:border-box;margin:0}
    #venclave-tab .t-name{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
    #venclave-tab section+section{margin-top:28px}
    #venclave-tab h3{font-size:15px;line-height:20px;font-weight:580}
    #venclave-tab .t-row{display:flex;align-items:center;justify-content:space-between;gap:8px 24px;padding:12px 0}
    #venclave-tab .t-row+.t-row{border-top:1px solid var(--t-line)}
    #venclave-tab .t-words{flex:1;min-width:0;overflow-wrap:anywhere}
    #venclave-tab .t-words p{color:var(--t-dim)}
    #venclave-tab .t-words p:empty{display:none}
    #venclave-tab .t-buttons{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px}
    #venclave-tab button{border:0;padding:0;font:inherit;color:inherit;cursor:pointer}
    #venclave-tab button:focus-visible{outline:2px solid var(--t-accent);outline-offset:2px}
    #venclave-tab .t-button{min-height:var(--cds-h-control,28px);padding:4px 12px;border-radius:8px;background:var(--cds-fill-secondary,#ffffff1a);white-space:nowrap}
    #venclave-tab .t-button:hover{background:var(--cds-fill-secondary-hover,#ffffff26)}
    #venclave-tab .t-button.t-main{background:var(--cds-fill-primary,#fff);color:var(--cds-on-primary,#000)}
    #venclave-tab .t-button.t-main:hover{opacity:.9}
    #venclave-tab .t-switch{position:relative;flex:none;width:36px;height:20px;border-radius:10px;background:var(--cds-fill-secondary-hover,#ffffff37);transition:background .14s}
    #venclave-tab .t-switch::after{content:"";position:absolute;top:2px;inset-inline-start:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.3);transition:translate .14s ease-out}
    #venclave-tab .t-switch[aria-checked=true]{background:var(--t-accent)}
    #venclave-tab .t-switch[aria-checked=true]::after{translate:16px}
    #venclave-tab .t-switch[aria-checked=true]:dir(rtl)::after{translate:-16px}
    #venclave-tab [aria-disabled=true]{opacity:.45;cursor:default}
    @media (max-width:767px){#venclave-tab{padding:16px 0;background:none;scrollbar-gutter:auto}}
    @media (max-width:520px){#venclave-tab .t-row:has(.t-buttons){flex-wrap:wrap}#venclave-tab .t-row:has(.t-buttons) .t-words{flex-basis:100%}#venclave-tab .t-buttons{justify-content:flex-start}}
    @media (forced-colors:active){#venclave-tab .t-switch,#venclave-tab .t-button{outline:1px solid}#venclave-tab .t-switch::after{background:ButtonText}}
    @media (prefers-reduced-motion:reduce){#venclave-tab *,#venclave-tab *::after{transition:none!important}}
  `;

  let status = null, telling = null, open = null, told = false;   // open: { dialog, entry, current, pane, before, watch } while our page shows
  const said = [];
  let give = null;
  const tell = what => { said.push(what); if (give) { give(said.shift()); give = null; } };
  const missing = what => { if (!told) { told = true; tell({ missing: what }); } };

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; if (tag === 'button') e.type = 'button'; return e; };
  const isOurs = e => !!e.closest(`[${OURS}]`);
  const marks = e => MARKS.map(name => e.getAttribute(name));
  const mark = (e, values) => MARKS.forEach((name, i) => { if (values[i] === null) e.removeAttribute(name); else e.setAttribute(name, values[i]); });
  const shown = dialog => [...dialog.querySelectorAll(`${ROW}[aria-current=page],${TAB}[aria-selected=true]`)].find(e => !isOurs(e));

  // The entry is a copy of one of Claude's that isn't open, so it looks like them in every version.
  function add(search) {
    const dialog = search.closest('[role=dialog]');
    if (!dialog || dialog.querySelector(`[${OURS}]`)) return;
    const like = [...dialog.querySelectorAll(`${ROW}:not([aria-current]),${TAB}[aria-selected=false]`)].pop(), item = like && like.closest('li');
    const copy = like && (item || like).cloneNode(true), entry = copy && (item ? copy.querySelector('button') : copy), icon = entry && entry.querySelector('[data-cds=Icon]');
    const label = icon ? icon.nextElementSibling : entry && !item && entry.querySelector('span');
    if (!label || item && !item.parentElement.matches('ul')) return missing('no row to copy');
    for (const e of [copy, ...copy.querySelectorAll('*')]) for (const name of ['id', 'data-testid', 'data-last-page', 'aria-controls', 'aria-describedby']) e.removeAttribute(name);
    label.textContent = NAME;
    while (label.nextSibling) label.nextSibling.remove();
    if (icon) icon.replaceChildren(VenclaveMark.create(20).el);
    entry.setAttribute(OURS, '');
    entry.tabIndex = 0;
    entry.addEventListener('click', e => { e.stopPropagation(); select(dialog, entry); });
    if (!item) return void like.parentElement.append(copy);
    const list = item.parentElement, line = list.parentElement.querySelector(':scope>[aria-hidden]'), group = list.cloneNode(false);
    group.append(copy);
    list.parentElement.append(...line ? [line.cloneNode(false)] : [], group);
  }

  function select(dialog, entry) {
    if (open) return;
    const current = shown(dialog), panel = dialog.querySelector('[data-perf-region=settings_panel]');
    if (!current || !panel) return missing(current ? 'no panel' : 'no open row');
    const before = { entry: marks(entry), current: marks(current) };
    mark(entry, before.current);
    mark(current, before.entry);
    open = { dialog, entry, current, before, pane: page() };
    dialog.setAttribute(OPEN, '');
    panel.after(open.pane.box);
    draw();
    entry.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // Claude can open another one by itself, as with a link. Only the list is watched, and only while our page shows.
    open.watch = new MutationObserver(() => { if (open && shown(open.dialog)) close(); });
    open.watch.observe(current.closest('nav,[role=tablist]'), { subtree: true, attributes: true, attributeFilter: ['aria-current', 'aria-selected'] });
    dialog.addEventListener('click', onPress, true);
    dialog.addEventListener('input', onSearch, true);
  }

  function close() {
    if (!open) return;
    const { dialog, entry, current, before, pane, watch } = open, other = shown(dialog);
    open = null;
    watch.disconnect();
    dialog.removeEventListener('click', onPress, true);
    dialog.removeEventListener('input', onSearch, true);
    dialog.removeAttribute(OPEN);
    pane.box.remove();
    mark(entry, before.entry);
    if (!other) mark(current, before.current);   // or else Claude has marked the one it opened
  }
  // Before Claude hears of the press, so it finds its list as it left it.
  function onPress(e) { const to = e.target.closest(`${ROW},${TAB}`); if (to && !isOurs(to)) close(); }
  // What the search finds is on Claude's pages.
  function onSearch(e) { if (e.target.matches('[data-settings-search]')) close(); }

  function row(title, text, ...controls) {
    const e = el('div', 't-row'), words = el('div', 't-words'), name = el('div', '', title), about = el('p', '', text);
    words.append(name, about);
    e.append(words, ...controls);
    return { e, name, about };
  }
  function section(title, ...rows) { const s = el('section'); s.append(el('h3', '', title), ...rows.map(r => r.e)); return s; }
  function toggle(key, label, text) {
    const b = el('button', 't-switch'), r = row(label, text, b);
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-description', text);
    b.addEventListener('click', () => {
      if (b.getAttribute('aria-disabled') === 'true') return;
      const value = b.getAttribute('aria-checked') !== 'true';
      b.setAttribute('aria-checked', value);
      tell({ set: key, value });
    });
    return { ...r, b };
  }
  function opens(title, text) {
    const b = el('button', 't-button', 'Open'), box = el('div', 't-buttons');
    b.setAttribute('aria-label', 'Open ' + title);
    b.addEventListener('click', toPanel);
    box.append(b);
    return row(title, text, box);
  }

  function page() {
    const box = el('div'), name = el('h2', 't-name', NAME), buttons = el('div', 't-buttons');
    box.id = 'venclave-tab';
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', NAME);
    const state = row('', '', buttons);
    state.about.setAttribute('role', 'status');
    const auto = toggle('auto', 'Look for updates', 'When Claude starts and every 30 minutes, on GitHub.');
    const install = toggle('install', 'Update automatically', 'Installs a new release when Claude starts. Off, it asks first.');
    const chat = toggle('tell', 'Tell new chats about Venclave', 'New chats get a short note about plugins that are on.');
    const on = !!window.__ClaudePluginsV2;
    box.append(name, section('Updates', state, auto, install), section('Chats', chat));
    if (on) box.append(section('Plugins and themes', opens('Venclave panel', 'Turn plugins on and off, change their settings and pick a theme.')));
    return { box, state, buttons, auto, install, chat, drawn: '' };
  }

  function when(at) {
    const d = new Date(at), time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? 'at ' + time : 'on ' + d.toLocaleDateString() + ' at ' + time;
  }
  // What is to be said, and the buttons for it: [label, what it does], the main one last.
  function news(u) {
    if (!u) return ['Updates are not running.', []];
    if (u.busy === 'update') return ['Updating. You can go on working.', []];
    const says = [], buttons = [['Check now', 'check']];
    if (u.done) says.push('Just updated.' + (u.done.restart ? ' Its own part works from the next start of Claude.' : ''));
    else if (u.unfinished) says.push('An update is waiting for the next start of Claude.');
    else if (u.offer) says.push(`${u.offer.version} is out.` + (u.atStart ? ' It installs itself at the next start of Claude.' : ''));
    else if (u.checked && !u.quiet) says.push('Up to date.');
    if (u.newer) says.push(`${u.newer} is out too. Restart Claude to get it.`);
    if (u.failed) says.push('The update did not work: ' + u.failed);
    const { installer, files } = u.done || !u.unfinished && u.offer || {};
    if (installer) { says.push('The part inside Claude needs the new installer.'); buttons.push(['Open release page', 'page']); }
    if (files) buttons.push([u.failed ? 'Try again' : 'Update', 'update']);
    says.push(u.busy === 'check' ? 'Looking on GitHub.' : (u.checked ? `Last checked ${when(u.checked)}.` : 'Not checked yet.') + (u.quiet ? ' The last try did not get through.' : ''));
    return [says.join(' '), buttons];
  }

  function draw() {
    if (!open) return;
    const { state, buttons, auto, install, chat } = open.pane, u = status, [text, does] = news(u), key = JSON.stringify(does);
    state.name.textContent = [NAME, u && u.version].filter(Boolean).join(' ');
    if (state.about.textContent !== text) state.about.textContent = text;
    if (open.pane.drawn !== key) {   // or else a button keeps its focus
      const inside = buttons.contains(document.activeElement);
      open.pane.drawn = key;
      buttons.replaceChildren(...does.map(([label, what]) => {
        const b = el('button', 't-button' + (what === 'update' ? ' t-main' : ''), label);
        b.addEventListener('click', () => { if (b.getAttribute('aria-disabled') !== 'true') tell({ do: what }); });
        return b;
      }));
      if (inside) (buttons.lastChild || open.entry).focus({ preventScroll: true });
    }
    for (const b of buttons.children) b.setAttribute('aria-disabled', !!(u && u.busy));
    chat.b.setAttribute('aria-checked', telling === true);
    chat.b.setAttribute('aria-disabled', telling === null);
    auto.b.setAttribute('aria-checked', !!(u && u.auto));
    auto.b.setAttribute('aria-disabled', !u);
    install.b.setAttribute('aria-checked', !!(u && u.install));
    install.b.setAttribute('aria-disabled', !(u && u.auto));   // nothing is found without looking
  }

  // Claude's dialog keeps the focus to itself, so it closes first. It can ask back, and then it stays and so does the panel.
  function toPanel() {
    const { dialog } = open, shut = [...dialog.querySelectorAll('[data-testid=settings-top-row] button,[data-testid=dialog-close]')].pop();
    if (!shut) return missing('no button to close it');
    shut.click();
    const until = performance.now() + 1500;
    (function look() {
      if (!dialog.isConnected || !dialog.checkVisibility()) setTimeout(() => window.__ClaudePluginsV2 && window.__ClaudePluginsV2.open(), 150);   // after Claude has put the focus back
      else if (performance.now() < until) requestAnimationFrame(look);
    })();
  }

  function onNew(e) {
    if (e.animationName !== 'venclave-settings') return;
    close();   // settings that open again begin on Claude's page
    add(e.target);
  }
  // Only for the log: settings are open, and no list that we know came.
  function onAddress() { if (!told && location.hash.startsWith('#settings')) setTimeout(() => { if (location.hash.startsWith('#settings') && !document.querySelector(`[${OURS}]`)) missing('no list'); }, 5000); }

  const style = el('style', '', CSS);
  document.head.append(style);
  document.addEventListener('animationstart', onNew, true);
  if (window.navigation) navigation.addEventListener('currententrychange', onAddress);

  window.__VenclaveTab = {
    show(now, tell) { status = now; telling = tell; draw(); },
    next() { if (give) give(null); return new Promise(yes => { give = null; if (said.length) yes(said.shift()); else give = yes; }); },
    leave() {
      close();
      document.removeEventListener('animationstart', onNew, true);
      if (window.navigation) navigation.removeEventListener('currententrychange', onAddress);
      for (const e of document.querySelectorAll(`[${OURS}]`)) {
        const group = e.closest('li') && e.closest('ul'), line = group && group.previousElementSibling;
        if (line && line.matches('[aria-hidden]')) line.remove();
        (group || e).remove();
      }
      style.remove();
      if (give) give(null);
      delete window.__VenclaveTab;
    },
  };
}
