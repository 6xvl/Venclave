// In Claude's page: a blossom in place of the usage ring, and the popup with the branch. The ring itself is only hidden, and
// "Claude's view" passes one press on to it.
window.__VenclaveLimits?.leave();
window.__VenclaveLimits = (() => {
  const RING = 'button[aria-haspopup="dialog"]', PETAL = 'M0 0C-5-2.4-7.4-8.6-3.3-12C-2.1-12.8-1-12 0-10.7C1-12 2.1-12.8 3.3-12C7.4-8.6 5-2.4 0 0Z', BLEED = 26, DROP = 70, LOW = 15, AGAIN = 5 * 60000;
  const quiet = ['pointerover', 'pointerenter', 'pointermove', 'mouseover', 'mouseenter', 'mousemove', 'focus', 'focusin', 'pointerdown', 'mousedown'];
  const known = new Map(), asked = new Map();   // chat -> the last rows; ticket -> the chat it was for
  let shutAt = -Infinity, claude = '', open = null, tip = null, tipTimer, frame = 0, pass = false, waiting = null, pending = [], ticket = 0;

  const style = document.createElement('style');
  style.textContent = `
  .vl-ring{display:inline-flex}.vl-on [data-ring-arc],.vl-on svg:has([data-ring-arc]){display:none}
  .vl-pop{--glow:var(--cds-clay,#d97757);--card:var(--cds-surface-2,#1f1f1f);--ink:var(--cds-text-primary,currentColor);--dim:color-mix(in srgb,var(--ink) 80%,transparent);--line:color-mix(in srgb,var(--ink) 11%,transparent);--bad:color-mix(in oklab,var(--cds-text-danger,#e5484d) 55%,var(--ink));
    position:fixed;z-index:2147483000;box-sizing:border-box;color:var(--ink);font-size:13px;line-height:1.35;font-variant-numeric:tabular-nums;border-radius:16px;outline:0;
    background:var(--card);box-shadow:0 0 0 1px var(--line),0 18px 50px rgba(0,0,0,.3)}
  .vl-box{width:352px;padding:16px 16px 12px 112px;background:radial-gradient(150px 260px at 34px 40%,color-mix(in srgb,var(--glow) 26%,transparent),transparent),var(--card)}
  .vl-box canvas{position:absolute;left:-${BLEED}px;top:-${BLEED}px;width:calc(100% + ${2 * BLEED}px);height:calc(100% + ${BLEED + DROP}px);pointer-events:none}
  .vl-row{position:relative}.vl-row+.vl-row{margin-top:10px;padding-top:10px;border-top:1px solid var(--line)}
  .vl-top{display:flex;align-items:baseline;justify-content:space-between;gap:8px}.vl-name{font-weight:600;overflow-wrap:anywhere}.vl-logo{display:inline-block;width:14px;height:14px;margin-inline-end:7px;vertical-align:-2px;background:currentColor;-webkit-mask:var(--logo) center/contain no-repeat;mask:var(--logo) center/contain no-repeat}.vl-here{font-weight:400;color:var(--dim);margin-inline-start:6px;font-size:12px}
  .vl-num{font-weight:600;font-size:15px;white-space:nowrap}.vl-num small{font-weight:400;font-size:12px;color:var(--dim);margin-inline-start:3px}
  .vl-row:first-of-type{padding-bottom:4px}.vl-row:first-of-type .vl-top{display:block}.vl-row:first-of-type .vl-num{display:block;font-size:34px;line-height:1.1;letter-spacing:-.02em;margin:4px 0 6px}.vl-row:first-of-type .vl-num small{font-size:13px;letter-spacing:0}
  .vl-low .vl-num{color:var(--bad)}.vl-line{display:flex;justify-content:space-between;gap:8px;font-size:12px;color:var(--dim);margin-top:2px}.vl-line span:last-child{text-align:end}
  .vl-short .vl-row:not(:first-of-type) .vl-line{display:none}
  .vl-foot{display:flex;justify-content:flex-end;margin-top:10px}.vl-foot button{all:unset;cursor:pointer;font-size:12px;color:var(--dim);border-radius:4px}.vl-foot button:hover{color:var(--ink)}.vl-foot button:focus-visible{outline:2px solid var(--glow);outline-offset:2px}
  .vl-tip{padding:7px 11px;border-radius:10px;pointer-events:none;white-space:nowrap}.vl-tip div+div{color:var(--dim);font-size:12px}`;
  document.head.append(style);

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const tight = row => row.windows.length ? row.windows.reduce((a, b) => b.left < a.left ? b : a) : null;
  const still = () => { try { return localStorage.getItem('venclave-still') === '1'; } catch { return false; } };
  const moving = () => !still() && !matchMedia('(prefers-reduced-motion:reduce)').matches && !document.querySelector('[data-reduce-motion="true"]');
  function when(iso) {
    const date = new Date(iso), time = { hour: 'numeric', minute: '2-digit' };
    return date.toLocaleString([], date.toDateString() === new Date().toDateString() ? time : { weekday: 'short', ...time });
  }
  const ago = at => { const min = Math.round((Date.now() - at) / 60000); return min < 3 ? '' : min < 60 ? `${min} min ago` : min < 2880 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`; };

  // Claude's name for the ring begins with "Usage"; the ring of the context popup has another name.
  const isRing = b => /^(Plan )?usage\b/i.test(b.getAttribute('aria-label') ?? '') && b.querySelector('[data-ring-arc]');
  const ringAt = target => { const b = target instanceof Element && target.closest(RING); return b && b.classList.contains('vl-on') ? b : null; };
  // The sidebar that floats has a ring of its own, which belongs to no chat: Claude shows the open chat's limits on it.
  const current = () => /\/(local_[\w-]+)/.exec(location.pathname)?.[1] ?? '';
  const chatAt = ring => chatOf(ring) ?? (ring.closest('.dframe-sidebar') ? current() : '');

  function blossom(left) {   // 0 to 100, or null
    const petals = [0, 1, 2, 3, 4].map(i => {
      const part = left === null ? 0 : Math.max(0, Math.min(1, left / 20 - i)), turn = `rotate(${i * 72})`;
      return `<path d="${PETAL}" transform="${turn}" fill="currentColor" opacity=".2"/>` + (part > .04 ? `<path d="${PETAL}" transform="${turn} scale(${part >= .97 ? 1 : (.4 + .5 * part).toFixed(2)})" fill="${left < LOW ? 'var(--cds-text-danger,#e5484d)' : 'var(--cds-clay,#d97757)'}"/>` : '');
    }).join('');
    return `<svg width="18" height="18" viewBox="-13.5 -13.5 27 27" aria-hidden="true">${petals}<circle r="2" fill="var(--cds-surface-1,#151515)"/></svg>`;
  }

  // The ring as Claude made it.
  function native(b) { b.querySelector('.vl-ring')?.remove(); b.classList.remove('vl-on'); }

  // A blossom on every ring whose chat is known. Claude can give the same ring to another chat, or to none.
  function rings() {
    frame = 0;
    for (const b of document.querySelectorAll(RING)) {
      if (!isRing(b)) { if (b.classList.contains('vl-on')) native(b); continue; }
      const chat = chatAt(b), rows = known.get(chat);
      if (!rows) { native(b); if (chat && ![...asked.values()].includes(chat)) ask(chat); continue; }
      const here = rows.find(r => r.here), left = here && tight(here)?.left;
      // The app itself keeps the first account's number fresh in the ring's name.
      const own = here?.id === 'claude' && /(\d+)%/.exec(b.getAttribute('aria-label')), value = own ? 100 - Math.min(100, +own[1]) : left ?? null;
      let mine = b.querySelector('.vl-ring');
      if (!mine) { mine = el('span', 'vl-ring'); b.querySelector('[data-ring-arc]').closest('svg').after(mine); }
      if (mine.dataset.left !== String(value)) { mine.dataset.left = value; mine.innerHTML = blossom(value); }
      b.classList.add('vl-on');
    }
    // The sidebar that floats keeps its ring for a while after it has gone.
    if (open && (!open.ring.isConnected || open.ring.matches('.dframe-root[data-collapsed]:not([data-hovering]) .dframe-sidebar *') || chatAt(open.ring) !== open.chat)) close();
  }
  const schedule = () => { frame ||= requestAnimationFrame(rings); };
  const ours = n => (n.nodeType === 1 ? n : n.parentElement)?.closest('.vl-ring,.vl-pop');
  const watch = new MutationObserver(all => { if (all.some(m => !ours(m.target))) schedule(); });

  function ask(chat, read = false) {
    const wish = { chat, read, ticket: ++ticket };
    asked.set(wish.ticket, chat);
    if (waiting) { const go = waiting; waiting = null; go(wish); } else pending.push(wish);
  }

  function place(e, ring) {
    const r = ring.getBoundingClientRect(), w = e.offsetWidth, room = r.top - 10 - BLEED - 6, edge = e.classList.contains('vl-box') ? BLEED + 6 : 8;
    e.style.left = Math.max(edge, Math.min(innerWidth - w - 12, r.right - w)) + 'px';
    e.style.bottom = innerHeight - r.top + 10 + 'px';
    if (e.offsetHeight > room) e.classList.add('vl-short');
  }

  function fill(o, rows) {
    const text = JSON.stringify(rows);
    if (o.text === text) return;
    o.text = text;
    const list = el('div'), seats = [];
    for (const r of rows) {
      const least = tight(r), row = el('div', 'vl-row' + (least && least.left < LOW ? ' vl-low' : '')), top = el('div', 'vl-top'), name = el('span', 'vl-name'), logo = /^claude(-\d+)?$/.test(r.id) ? claude : r.logo;
      if (logo) { const mark = el('i', 'vl-logo'); mark.style.setProperty('--logo', logo); name.append(mark); }   // in the colour of the text, so it is seen on every theme
      name.append(r.name);
      if (r.here) name.append(el('span', 'vl-here', 'this chat'));
      top.append(name); row.append(top);
      if (least) { const n = el('span', 'vl-num', least.left + '%'); n.append(el('small', '', 'left')); top.append(n); }
      for (const w of r.windows) { const line = el('div', 'vl-line'); line.append(el('span', '', w.label + (r.windows.length > 1 ? ` ${w.left}%` : '')), el('span', '', w.resets ? 'resets ' + when(w.resets) : '')); row.append(line); }
      if (r.why) row.append(el('div', 'vl-line', r.why));
      if (r.at && ago(r.at)) row.append(el('div', 'vl-line', 'Last heard ' + ago(r.at)));
      list.append(row); seats.push([r, least, row]);
    }
    o.list.replaceChildren(...list.childNodes);
    place(o.box, o.ring);
    const places = seats.map(([r, least, row], i) => ({ id: r.id, y: row.offsetTop + row.offsetHeight / 2 + 4, size: i ? 29 : 41, left: least ? least.left / 100 : null }));
    if (o.tree) return o.tree.set(places);
    const css = getComputedStyle(o.box), p = VenclaveSprites.palette({ glow: css.getPropertyValue('--glow'), back: css.getPropertyValue('--card'), card: css.getPropertyValue('--card') });
    o.tree = LimitsTree.start(o.canvas, { rows: places, tones: p.tones, bark: p.bark, moving: moving(), settled: performance.now() - shutAt < AGAIN, bleed: BLEED, drop: DROP });
  }

  function show(ring) {
    untip();
    const chat = chatAt(ring);
    if (!known.has(chat)) { native(ring); return false; }
    const box = el('div', 'vl-pop vl-box'), canvas = el('canvas'), list = el('div'), foot = el('div', 'vl-foot'), swap = el('button', '', "Claude's view");
    canvas.setAttribute('aria-hidden', 'true'); box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'What is left of your limits'); box.tabIndex = -1; swap.type = 'button';
    box.setAttribute('data-peek-owner', '');   // the sidebar that floats stays while the mouse is in here
    foot.append(swap); box.append(list, foot, canvas); document.body.append(box);
    const o = open = { ring, chat, box, canvas, list, tree: null, text: '', timer: setInterval(() => ask(chat, true), 60000) };
    swap.onclick = () => { close(); pass = true; try { ring.click(); } finally { pass = false; } };
    fill(o, known.get(chat));
    Motion.enter(box, 'bottom');
    box.focus({ preventScroll: true });
    ask(chat, true);
    return true;
  }
  function close(back) {
    const o = open;
    if (!o) return;
    open = null; shutAt = performance.now(); clearInterval(o.timer); o.tree?.stop();
    const move = Motion.leave(o.box, 'bottom'), gone = () => o.box.remove();
    if (move) move.finished.then(gone, gone); else gone();
    if (back) o.ring.focus({ preventScroll: true });
  }

  function hint(ring) {
    const here = known.get(chatAt(ring))?.find(r => r.here), least = here && tight(here);
    if (open || !here || !ring.isConnected) return;
    tip = el('div', 'vl-pop vl-tip'); tip.append(el('div', '', least ? `${here.name}: ${least.left}% left` : here.name));
    if (least || here.why) tip.append(el('div', '', least ? least.label + (least.resets ? ', resets ' + when(least.resets) : '') : here.why));
    if (here.at && ago(here.at)) tip.append(el('div', '', 'Last heard ' + ago(here.at)));
    document.body.append(tip); place(tip, ring); Motion.enter(tip, 'bottom');
  }
  function untip() { clearTimeout(tipTimer); tipTimer = null; tip?.remove(); tip = null; }

  // Claude's own handlers sit further in, so what is stopped here never opens its popup or its hint.
  const hush = e => {
    const ring = ringAt(e.target);
    if (!ring || pass) return;
    e.stopPropagation();
    if (e.type === 'pointerover' && !tip && !tipTimer) tipTimer = setTimeout(hint, 350, ring);
  };
  const out = e => { const ring = ringAt(e.target); if (ring && !ring.contains(e.relatedTarget)) untip(); };
  const click = e => {
    const ring = ringAt(e.target);
    if (pass) return;
    if (ring) { if (open) close(); else if (!show(ring)) return; e.stopPropagation(); e.preventDefault(); } else if (open && !open.box.contains(e.target)) close();
  };
  const key = e => { if (e.key === 'Escape' && open) { e.stopPropagation(); e.preventDefault(); close(true); } };
  const moved = () => { if (open) place(open.box, open.ring); };

  for (const type of quiet) window.addEventListener(type, hush, true);
  window.addEventListener('pointerout', out, true); window.addEventListener('click', click, true); window.addEventListener('keydown', key, true); window.addEventListener('resize', moved);
  watch.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-label', 'data-hovering'] });
  schedule();
  claudeLogo().then(path => { if (path) claude = logoOf(path); });

  return {
    next() { return pending.length ? Promise.resolve(pending.shift()) : new Promise(done => { waiting = done; }); },
    load({ ticket: t, rows }) {
      const chat = asked.get(t); asked.delete(t);
      if (chat === undefined) return;
      known.set(chat, rows); schedule();
      if (open?.chat === chat) fill(open, rows);
    },
    changed() {
      const shown = new Set([...document.querySelectorAll('.vl-on')].map(chatAt)).add(current());   // known before the sidebar floats, so its ring is a blossom at once
      for (const chat of [...known.keys()]) if (shown.has(chat)) ask(chat); else known.delete(chat);
    },
    leave() {
      watch.disconnect(); cancelAnimationFrame(frame); untip();
      if (open) { clearInterval(open.timer); open.tree?.stop(); open.box.remove(); open = null; }
      for (const type of quiet) window.removeEventListener(type, hush, true);
      window.removeEventListener('pointerout', out, true); window.removeEventListener('click', click, true); window.removeEventListener('keydown', key, true); window.removeEventListener('resize', moved);
      document.querySelectorAll('.vl-ring').forEach(e => e.remove()); document.querySelectorAll('.vl-on').forEach(e => e.classList.remove('vl-on'));
      style.remove(); waiting?.(null); delete window.__VenclaveLimits;
    },
  };
})();
