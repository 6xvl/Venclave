(() => {
  window.__VenclaveChatSearch?.leave();
  let dialog, input, query, tab, group, template, style, active = -1, id = 0, timer, queued, waiter, rows = [];
  const groupName = 'In messages';
  const age = new Intl.RelativeTimeFormat(document.documentElement.lang || undefined, { numeric: 'auto' });
  function time(at) {
    if (!at) return '';
    const seconds = (at - Date.now()) / 1000;
    for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]]) {
      if (Math.abs(seconds) >= size || unit === 'second') return age.format(Math.round(seconds / size), unit);
    }
  }
  function send(request) {
    if (waiter) { const done = waiter; waiter = null; done(request); }
    else queued = { ...request, open: request.open || queued?.open };
  }
  function select(index) {
    active = index;
    group?.querySelectorAll('[role=option]').forEach((row, i) => {
      row.setAttribute('aria-selected', String(i === index));
      row.classList.toggle('bg-fill-ghost-selected', i === index);
      if (i === index) row.scrollIntoView({ block: 'nearest' });
    });
  }
  function clear() { group?.remove(); group = template = null; active = -1; }
  function open(row) {
    if (!/^[\w-]{1,128}$/.test(row.id)) return;
    send({ id, openChat: row.id });
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  }
  function render() {
    const list = dialog?.querySelector('#command-palette-results[role=listbox]');
    const native = list?.querySelector('[role=group]:not([data-chat-search]) > [role=presentation] > button[role=option]');
    if (native) {
      // Claude's list has headings only until something is typed, so that of before stays.
      const wrapper = native.parentElement, heading = wrapper.parentElement.firstElementChild;
      const icon = list.querySelector('[data-item-type=session] [data-cds=Icon], [data-item-type=conversation] [data-cds=Icon]');
      style = { ...style, wrapper: wrapper.className, row: native.className, detail: native.lastElementChild?.className || '' };
      if (heading !== wrapper) style.heading = heading.className;
      if (icon) style.icon = icon;
    }
    if (!rows.length || !list || !style) { clear(); return; }
    if (group?.parentElement === list && template === native && list.lastElementChild === group) return;
    clear();
    template = native;
    group = document.createElement('div');
    group.dataset.chatSearch = '';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', groupName);
    const label = document.createElement('div');
    label.className = style.heading || style.detail;
    label.textContent = groupName;
    group.append(label);
    rows.forEach((row, i) => {
      const wrap = document.createElement('div'), b = document.createElement('button');
      wrap.className = style.wrapper;
      wrap.setAttribute('role', 'presentation');
      b.className = style.row;
      b.classList.remove('bg-fill-ghost-selected', 'enter-row');
      b.type = 'button'; b.tabIndex = -1;
      b.setAttribute('role', 'option'); b.setAttribute('aria-selected', 'false');
      const copy = document.createElement('div'), title = document.createElement('span'), excerpt = document.createElement('span'), mark = document.createElement('mark'), when = document.createElement('span');
      Object.assign(copy.style, { display: 'flex', alignItems: 'baseline', gap: '8px', minWidth: '0', flex: '1' });
      title.textContent = row.title || row.id;
      for (const line of [title, excerpt]) Object.assign(line.style, { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: '0' });
      title.style.flex = '0 1 auto'; title.style.maxWidth = '45%';
      excerpt.className = style.detail;
      Object.assign(excerpt.style, { display: 'block', flex: '1 1 0' });
      mark.textContent = row.hit;
      Object.assign(mark.style, { background: 'none', color: 'var(--cds-text-primary, inherit)', fontWeight: '600' });
      excerpt.append(document.createTextNode(row.before.slice(-24)), mark, document.createTextNode(row.after));
      when.className = style.detail;
      when.textContent = time(row.at);
      if (style.icon) copy.append(style.icon.cloneNode(true));
      copy.append(title, excerpt); b.append(copy, when); wrap.append(b); group.append(wrap);
      b.addEventListener('pointermove', () => { if (active !== i) select(i); });
      b.addEventListener('mousedown', e => e.preventDefault());
      b.addEventListener('click', () => open(row));
    });
    list.append(group);
  }
  function sync() {
    const next = document.querySelector('[data-command-palette][data-open]');
    const field = next?.querySelector('textarea#command-palette-input');
    const mode = next?.querySelector('[data-palette-tab][aria-selected=true]')?.dataset.paletteTab;
    const text = field?.value.trim();
    if (field === input && text === query && mode === tab && next === dialog) { render(); return; }
    const opened = next && next !== dialog;
    if (next !== dialog) style = null;
    dialog = next; input = field; query = text; tab = mode;
    const turn = ++id;
    rows = []; clear(); clearTimeout(timer);
    if (opened) send({ id: turn, open: true });
    if (['all', 'session'].includes(mode) && (text?.match(/[\p{L}\p{N}]/gu)?.length || 0) >= 2 && text.length <= 512) {
      timer = setTimeout(() => send({ id: turn, text }), 120);
    }
  }
  function key(e) {
    if (!group?.isConnected || e.target !== input || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (active < 0) {
      if (e.key !== 'ArrowDown') return;
      const options = dialog.querySelectorAll('#command-palette-results [role=option]:not([data-chat-search] *)');
      if (options.length && options[options.length - 1].getAttribute('aria-selected') !== 'true') return;
      select(0);
    } else if (e.key === 'ArrowDown') select(Math.min(active + 1, rows.length - 1));
    else if (e.key === 'ArrowUp') {
      select(active - 1);
      if (active < 0) dialog.querySelector('#command-palette-results [role=option][aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') open(rows[active]);
    else return;
    e.preventDefault(); e.stopImmediatePropagation();
  }
  // Claude's own rows and ours: only one of them is chosen, the last one touched.
  const theirs = node => node.closest?.('#command-palette-results [role=option]') && !group?.contains(node);
  const over = e => { if (active >= 0 && theirs(e.target)) select(-1); };
  const observer = new MutationObserver(records => {
    if (active >= 0 && records.some(r => r.attributeName === 'aria-selected' && theirs(r.target) && r.target.getAttribute('aria-selected') === 'true')) select(-1);
    if (records.every(r => group?.contains(r.target))) return;
    if (dialog?.isConnected && !records.some(r => dialog.contains(r.target))) return;
    sync();
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-selected', 'data-open'] });
  document.addEventListener('input', sync);
  window.addEventListener('keydown', key, true);
  document.addEventListener('pointermove', over);
  window.__VenclaveChatSearch = {
    next() { if (queued) { const value = queued; queued = null; return value; } return new Promise(resolve => { waiter = resolve; }); },
    show(turn, result) { if (turn === id) { rows = result; clear(); render(); } },
    leave() {
      clearTimeout(timer); observer.disconnect(); clear();
      document.removeEventListener('input', sync); window.removeEventListener('keydown', key, true); document.removeEventListener('pointermove', over);
      waiter?.(null); delete window.__VenclaveChatSearch;
    },
  };
  sync();
})();
