// A page with Claude's settings as Claude 20.3155 builds them, for tests: the dialog, its list of rows or tabs, and React's way
// of drawing, which writes only what changed since it drew last. claude: the text of Claude's own stylesheet, for pictures.
//   Claude.open(), close(), go(section), narrow(yes), again() (draws the list anew), at() (the open section)
const LOOK = `
  *,::before,::after{box-sizing:border-box}
  button,input{font:inherit;color:inherit;border:0;background:none}
  h2,h3,p,ul{margin:0;padding:0;font-size:inherit}ul{list-style:none}
  .contents{display:contents}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden}
  [role=dialog]{position:fixed;inset:0;margin:auto;outline:0;border-radius:16px;background:var(--cds-surface-2);font:400 14px/20px system-ui;color:var(--cds-text-primary)}
  .grid{display:grid;grid-template:auto minmax(0,1fr)/auto minmax(0,1fr);width:calc(100vw - 2rem);max-width:1024px;height:800px;max-height:calc(100vh - 2rem)}
  .row-start-1{grid-row:1;grid-column:1/-1}.row-start-2{grid-row:2}
  nav{display:flex;flex-direction:column;width:220px;min-height:0;background:var(--cds-surface-1);border-right:1px solid var(--cds-alpha-2)}
  .scroll{display:flex;flex-direction:column;gap:8px;min-height:0;overflow-y:auto;padding:12px 16px}.border-t{border-top:1px solid var(--cds-alpha-2);margin:0 8px}
  .hit-row{display:flex;align-items:center;gap:12px;width:100%;height:32px;padding:4px 8px;border-radius:8px;text-align:start}
  .current-nav-row{background:var(--cds-alpha-2)}[data-cds=Icon]{width:20px;height:20px;display:grid;place-items:center}
  [data-perf-region=settings_panel]{display:flex;flex:1;flex-direction:column;min-width:0;min-height:0;padding:16px}
  .small{display:flex;flex-direction:column;width:calc(100vw - 2rem);height:calc(100vh - 2rem);padding:16px 24px;overflow-y:auto}
  [role=tablist]{display:flex}[role=tab]{padding:4px 12px;border-radius:8px;white-space:nowrap}[role=tab][aria-selected=true]{background:var(--cds-alpha-2)}`;
const COLOURS = {
  dark: '--cds-surface-1:#191919;--cds-surface-2:#1f1f1f;--cds-surface-popover:#303030;--cds-text-primary:#ffffffed;--cds-text-secondary:#ffffff91;--cds-border-line:#ffffff1f;--cds-alpha-1:#ffffff12;--cds-alpha-2:#ffffff1f',
  light: '--cds-surface-1:#fafafa;--cds-surface-2:#fff;--cds-surface-popover:#fff;--cds-text-primary:#000000e6;--cds-text-secondary:#0009;--cds-border-line:#0000001f;--cds-alpha-1:#0000000d;--cds-alpha-2:#0000001a;--cds-fill-ghost-hover:#0000000d;--cds-fill-secondary:#0000001a;--cds-fill-secondary-hover:#0003;--cds-fill-primary:#1a1a1a;--cds-on-primary:#fff',
};

function claude() {
  const GROUPS = [['Account', 'Billing', 'Usage'], ['Appearance', 'Your Claude', 'Capabilities', 'Notifications', 'Privacy', 'Wellbeing'], ['Plugins', 'Code']];
  const IDS = { Account: 'account-settings', Billing: 'billing-settings', Appearance: 'general-settings', Privacy: 'data-privacy-controls' };
  const REST = 'hit-row hit-row-main flex h-list-row w-full items-center gap-sm rounded px-sm text-start text-body focus-visible:shadow-focus focus-visible:outline-hidden h-auto! py-1 min-h-list-row pe-xs ';
  const ROW = { on: REST + 'current-nav-row bg-fill-ghost-selected hover:layers-1-fill-ghost-hover text-primary font-normal font-control', off: REST + 'font-normal font-control text-primary hover:bg-fill-ghost-hover' };
  const GLYPH = '<svg width=16 height=16 viewBox="0 0 16 16" fill=none stroke=currentColor stroke-width=1.4><circle cx=8 cy=8 r=5.5 /></svg>';
  let section = 'Appearance', small = false, dialog = null, props = new Map();
  const el = (tag, attrs, ...inside) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); e.append(...inside); return e; };
  const set = (e, next) => { const last = props.get(e) || {}; for (const k of Object.keys(next)) if (last[k] !== next[k]) { if (next[k] == null) e.removeAttribute(k); else e.setAttribute(k, next[k]); } props.set(e, next); };
  const icon = () => { const i = el('span', { 'data-cds': 'Icon', 'aria-hidden': 'true', class: 'shrink-0 text-primary' }); i.innerHTML = GLYPH; return i; };
  let items = [], panel = null, text = null;

  const search = () => el('label', { class: 'flex h-control w-full cursor-text items-center gap-sm rounded px-sm bg-fill-field shadow-field-ring field-fill' }, icon(), el('input', { 'data-settings-search': '', 'data-testid': 'settings-search', role: 'combobox', type: 'text', placeholder: 'Search', class: 'cds-input min-w-0 flex-1 border-0 bg-transparent p-0 text-body text-primary outline-none' }));
  function list() {
    const nav = el('nav', { 'data-perf-region': 'settings_nav', 'aria-label': 'Settings', class: 'row-start-2 flex w-55 min-h-0 shrink-0 flex-col border-e border-divider bg-surface-1 rounded-es-dialog' });
    const scroll = el('div', { class: 'scroll flex min-h-0 flex-1 flex-col gap-sm overflow-y-auto px-lg pt-md pb-lg' });
    GROUPS.forEach((names, i) => {
      if (i) scroll.append(el('div', { 'aria-hidden': 'true', class: 'border-t border-alpha-2 mx-sm' }));
      scroll.append(el('ul', { class: 'flex flex-col hit-gap-y-px' }, ...names.map(name => {
        const b = el('button', { type: 'button', 'data-testid': 'settings-nav-row' }, icon(), el('span', { class: 'min-w-0 flex-1 overflow-hidden text-ellipsis' }, name));
        b.addEventListener('click', () => go(name)); items.push([name, b]);
        return el('li', { 'data-testid': IDS[name] }, b);
      })));
    });
    nav.append(el('div', { class: 'contents' }, el('div', { class: 'shrink-0 px-lg pt-lg', style: 'padding:16px 16px 0' }, search()), scroll));
    return nav;
  }
  function tabs() {
    const row = el('div', { role: 'tablist', 'data-orientation': 'horizontal', class: 'cds-tabs w-max' }, ...GROUPS.flat().map(name => {
      const b = el('button', { type: 'button', role: 'tab', 'data-testid': IDS[name], 'data-cds-tab-variant': 'pill', class: 'cds-reset cds-tab text-body font-medium' }, el('span', {}, name), el('span', { hidden: '', 'data-cds-disabled-reason': '' }));
      b.addEventListener('click', () => go(name)); items.push([name, b]);
      return b;
    }));
    return el('div', { class: 'shrink-0 pb-md' }, el('div', { class: 'pb-sm', style: 'padding-bottom:8px' }, search()), el('div', { class: 'cds-pager-scroller overflow-x-auto', style: 'overflow-x:auto' }, row));
  }
  const exit = () => { const b = el('button', { type: 'button', 'aria-label': 'Close', 'data-testid': small ? 'dialog-close' : null, style: 'width:28px;height:28px' }, '✕'); b.addEventListener('click', close); return b; };
  function draw() {
    for (const [name, b] of items) set(b, small ? { 'aria-selected': String(name === section), 'data-active': name === section ? '' : null, tabindex: name === section ? '0' : '-1' } : { 'aria-current': name === section ? 'page' : null, class: name === section ? ROW.on : ROW.off });
    if (text) text.textContent = section + ' of Claude';
  }
  function open() {
    if (dialog) return;
    items = []; props = new Map();
    text = el('h3', { class: 'text-heading-semibold' });
    panel = el('div', { 'data-perf-region': 'settings_panel', class: 'flex min-h-0 min-w-0 flex-1 flex-col rounded-b-[inherit] bg-surface-2' }, el('div', { class: 'p-lg' }, text));
    const top = el('div', { 'data-testid': 'settings-top-row', class: 'col-span-full row-start-1 flex shrink-0 items-center justify-between gap-md border-b border-divider ps-lg pe-sm', style: 'display:flex;justify-content:space-between;align-items:center;height:44px;padding:0 8px 0 16px' }, el('div', { class: 'text-heading font-semibold' }, 'Settings'), exit());
    dialog = el('div', { role: 'dialog', tabindex: '-1', 'data-open': '', 'data-cds': 'Dialog', class: small ? 'small bg-surface-2 rounded-dialog' : 'grid grid-cols-[auto_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] rounded-dialog bg-surface-2' });
    dialog.append(...small ? [top, tabs(), el('div', { class: 'contents' }, panel)] : [el('div', { class: 'contents rounded-ee-[inherit]' }, list(), top, el('div', { class: 'contents rounded-[inherit]' }, panel))]);
    document.body.append(el('div', { 'data-cds-portal': '', class: 'cds-root' }, dialog));
    location.hash = '#settings/' + section; draw(); dialog.focus();
  }
  function close() { if (!dialog) return; const d = dialog; dialog = null; d.removeAttribute('data-open'); setTimeout(() => d.parentElement.remove(), 120); history.replaceState(null, '', location.pathname); }
  function go(name) { section = name; draw(); }
  addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented) close(); });
  addEventListener('hashchange', () => { if (!location.hash.startsWith('#settings')) close(); });
  window.Claude = {
    open, close, go, at: () => section,
    narrow(yes) { small = yes; if (dialog) { dialog.parentElement.remove(); dialog = null; open(); } },
    again() { const old = dialog.querySelector('nav'); items = []; props = new Map(); old.replaceWith(list()); draw(); },
  };
}

module.exports = (mode, { claude: css = '', body = '' } = {}) => `<!doctype html><html class="cds-root" data-mode="${mode}" style="color-scheme:${mode}"><meta charset=utf8><style>${css ? css.replace(/<\//g, '<\\/') : `:root{${COLOURS[mode]};--cds-fill-accent:#257de0}` + LOOK}</style><body style="margin:0;background:var(--cds-surface-0,var(--cds-surface-1));color:var(--cds-text-primary)">${body}<script>(${claude})()</script>`;
