// The Map tab of the panel: who leads whom in a chat's crew, what each one does, and what they found. It only shows what
// the crew reported, and it only reads. Nothing runs while the tab isn't shown. The page is given the list of chats with a
// crew (`crews`), says which one it shows ({do:'crew', id}; '' when it shows none) and is then given that one (`crew`).
//   VenclaveMap.join(kit, pages, coloursOf) gives { take(status), leave() }
// It exists only while Crews are on, and listens to the window and watches sizes only while its tab is shown.
const VenclaveMap = (() => {
  const W = 236, H = 104, GX = 24, GY = 48, SY = 12, IN = 30, YOU = 40, SILENT = 10 * 60000;
  const CSS = `#venclave .v-list:has(>div>.vmap){grid-auto-rows:minmax(0,1fr);overflow:hidden;padding-bottom:0}
  #venclave .vmap{grid-column:1/-1;position:relative;display:flex;flex-direction:column;min-height:0;height:100%;font-size:13.5px;line-height:19px;color:var(--v-text);--vm-good:color-mix(in srgb,#2fa866 72%,var(--v-text));--vm-bad:color-mix(in srgb,#e5484d 76%,var(--v-text))}
  #venclave .vmap [hidden]{display:none!important}
  #venclave .vmap button,#venclave .vmap select{font:inherit;color:inherit;border:0;cursor:pointer;margin:0}
  #venclave .vmap :is(button,select,.vm-stage):focus-visible{outline:2px solid var(--v-accent);outline-offset:2px}
  #venclave .vm-head{display:flex;align-items:center;gap:10px;padding-bottom:8px;min-height:32px}
  #venclave .vm-head select{height:32px;max-width:min(340px,60%);text-overflow:ellipsis;padding:0 10px;border-radius:9px;background:var(--v-hover)} #venclave .vm-head option{background:var(--cds-surface-popover,#222);color:var(--v-text)}
  #venclave .vm-sum{margin-left:auto;color:var(--v-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #venclave .vm-btn{height:32px;padding:0 12px;border-radius:9px;background:var(--v-hover);font-weight:600}
  #venclave .vm-body{flex:1;min-height:0;display:flex;gap:10px;padding-bottom:12px}
  #venclave .vm-stage{position:relative;flex:1;min-width:0;overflow:hidden;touch-action:none;cursor:grab;border-radius:14px;box-shadow:inset 0 0 0 1px var(--v-line);outline-offset:-2px!important}
  #venclave .vm-world{position:absolute;left:0;top:0;width:0;height:0;transform-origin:0 0}
  #venclave .vm-world>svg{position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible;pointer-events:none}
  #venclave .vm-link{fill:none;stroke:color-mix(in srgb,var(--v-text) 28%,transparent);stroke-width:calc(2px * var(--vm-k,1))}
  #venclave .vm-petal{fill:var(--v-accent);stroke:var(--v-text);stroke-width:.5}
  #venclave .vm-node{position:absolute;display:grid;grid-template-columns:60px minmax(0,1fr);column-gap:9px;width:${W}px;height:${H}px;padding:5px 10px 5px 6px;border-radius:15px;text-align:left;background:var(--v-card,var(--cds-surface-2,#1f1f1f));box-shadow:inset 0 0 0 1px var(--v-line),0 6px 18px #0002;--s:var(--v-dim)}
  #venclave .vm-face{display:flex;flex-direction:column;align-items:center} #venclave .vm-node canvas{width:44px;height:44px;flex:none}
  #venclave .vm-state{display:flex;flex-direction:column;align-items:center;width:64px;font-size:10.5px;line-height:13px;font-weight:600;text-align:center;color:var(--s)}
  #venclave .vm-state svg{width:14px;height:14px}
  #venclave .vm-text{min-width:0} #venclave .vm-text b{display:block;font-size:14.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #venclave .vm-ai{display:inline-block;max-width:100%;padding:0 7px;border-radius:7px;background:var(--v-hover);color:var(--v-dim);font-size:11.5px;line-height:17px;vertical-align:top;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #venclave .vm-now{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;margin-top:2px;font-size:12.5px;line-height:17px;overflow-wrap:anywhere}
  #venclave .vm-lead{box-shadow:inset 0 0 0 2px color-mix(in srgb,var(--v-accent) 70%,transparent),0 8px 22px #0002}
  #venclave .st-working{--s:color-mix(in srgb,var(--v-accent) 65%,var(--v-text))} #venclave .st-done{--s:var(--vm-good)} #venclave .st-failed{--s:var(--vm-bad)}
  #venclave .vm-node.st-done{box-shadow:inset 0 0 0 1.5px var(--vm-good)} #venclave .vm-node.st-failed{box-shadow:inset 0 0 0 2px var(--vm-bad)}
  #venclave .vm-node:is(.st-waiting,.st-silent){box-shadow:none;border:1.5px dashed color-mix(in srgb,var(--v-text) 38%,transparent)}
  #venclave .vm-node:is(.st-stopped,.st-expected){box-shadow:none;border:1.5px dotted color-mix(in srgb,var(--v-text) 38%,transparent);background:transparent}
  #venclave .vm-you{position:absolute;display:flex;align-items:center;justify-content:center;gap:7px;width:104px;height:${YOU}px;border-radius:20px;box-shadow:inset 0 0 0 2px color-mix(in srgb,var(--v-text) 40%,transparent);font-weight:700} #venclave .vm-you svg{width:18px;height:18px}
  #venclave .mid .vm-node{display:flex;align-items:center;gap:10px} #venclave .mid .vm-node :is(.vm-ai,.vm-now,.vm-state span){display:none} #venclave .mid .vm-node .vm-face{flex-direction:row-reverse;gap:0} #venclave .mid .vm-node canvas{width:70px;height:70px}
  #venclave .mid .vm-state{width:auto;position:absolute;right:8px;bottom:6px} #venclave .mid .vm-state svg{width:26px;height:26px} #venclave .mid .vm-text{flex:1} #venclave .mid .vm-text b{font-size:min(26px,calc(13px * var(--vm-k)));line-height:1.25}
  #venclave .far .vm-node{display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--s) 34%,var(--v-card,#1f1f1f))} #venclave .far .vm-node :is(canvas,.vm-text,.vm-state span){display:none}
  #venclave .far .vm-state{color:var(--v-text)} #venclave .far .vm-state svg{width:min(76px,calc(18px * var(--vm-k)));height:min(76px,calc(18px * var(--vm-k)))}
  #venclave .far .vm-you span{display:none}
  #venclave .vm-zoom{position:absolute;left:50%;bottom:8px;transform:translateX(-50%);display:flex;align-items:center;gap:2px;padding:3px;border-radius:12px;background:var(--v-card,#1f1f1f);box-shadow:0 0 0 1px var(--v-line),0 6px 18px #0003}
  #venclave .vm-zoom button{min-width:34px;height:32px;padding:0 8px;border-radius:9px;background:none;font-weight:600} #venclave .vm-zoom button:hover{background:var(--v-hover)} #venclave .vm-zoom output{min-width:42px;text-align:center;font-size:12px;color:var(--v-dim)}
  #venclave .vm-mini{position:absolute;right:8px;bottom:8px;width:132px;height:84px;border-radius:10px;background:var(--v-card,#1f1f1f);box-shadow:0 0 0 1px var(--v-line);color:var(--v-text);cursor:pointer}
  #venclave .vm-board{width:262px;flex:none;display:flex;flex-direction:column;min-height:0;border-radius:14px;box-shadow:inset 0 0 0 1px var(--v-line);padding:10px 4px 6px 12px}
  #venclave .vm-board h3,#venclave .vm-side h3{margin:0 0 6px;font-size:13px;font-weight:650;color:var(--v-text)}
  #venclave .vm-title{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-right:8px}
  #venclave .vm-list{flex:1;min-height:0;overflow:auto;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--v-text) 22%,transparent) transparent;padding-right:8px}
  #venclave .vm-item{display:block;width:100%;margin:0 0 10px;padding:0 0 0 9px;border-left:3px solid var(--v-line)!important;background:none;text-align:left;content-visibility:auto;contain-intrinsic-size:auto 70px}
  #venclave .vm-item small{display:block;font-size:11.5px;color:var(--v-dim);overflow-wrap:anywhere} #venclave .vm-item small b{color:var(--v-text);font-size:12.5px;margin-right:6px}
  #venclave .vm-item span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden;white-space:pre-wrap;overflow-wrap:anywhere} #venclave .vm-item[aria-expanded=true] span{display:block}
  #venclave .vm-item.k-failed{border-left-color:var(--vm-bad)!important} #venclave .vm-item.k-handover{border-left-color:var(--vm-good)!important}
  #venclave .vm-side{position:absolute;z-index:3;top:0;right:0;bottom:12px;width:min(340px,100%);display:flex;flex-direction:column;padding:12px 4px 8px 14px;border-radius:14px;background:var(--v-card,var(--cds-surface-2,#1f1f1f));box-shadow:0 0 0 1px var(--v-line),-10px 0 34px #0004}
  #venclave .vm-side p{margin:0 0 8px;overflow-wrap:anywhere} #venclave .vm-side .vm-dim{color:var(--v-dim)} #venclave .vm-side .vm-title h3{font-size:16px;overflow-wrap:anywhere;min-width:0}
  #venclave .vm-empty{margin:auto;max-width:380px;padding:24px;text-align:center} #venclave .vm-empty h2{margin:0 0 6px;font-size:21px;line-height:27px} #venclave .vm-empty p{margin:0;color:var(--v-dim)}
  #venclave .vm-narrow .vm-board{display:none;position:absolute;z-index:2;left:0;right:0;bottom:12px;height:70%;width:auto;background:var(--v-card,#1f1f1f);box-shadow:0 0 0 1px var(--v-line),0 -10px 34px #0004} #venclave .vm-narrow.vm-open .vm-board{display:flex}
  #venclave .vmap:not(.vm-narrow) .vm-only{display:none}`;

  const PATHS = {
    working: 'M21 12a9 9 0 1 1-6.2-8.56', waiting: 'M6 2h12M6 22h12M7 2v4l5 6-5 6v4M17 2v4l-5 6 5 6v4', done: 'M20 6 9 17l-5-5', failed: 'M18 6 6 18M6 6l12 12',
    stopped: 'M6 6h12v12H6z', silent: 'M12 7v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z', expected: 'M5 12h.01M12 12h.01M19 12h.01', you: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 8 0 0 1 16 0',
  };
  const WORDS = { working: 'Working', waiting: 'Waiting', done: 'Done', failed: 'Failed', stopped: 'Stopped', expected: 'Not started yet' };
  const KINDS = { finding: 'Finding', failed: 'Failed try', job: 'Open job', handover: 'Handover' };
  const MOODS = { working: 'curious', waiting: 'calm', done: 'wink', failed: 'worried', stopped: 'asleep', silent: 'asleep', expected: 'asleep' };
  const PETAL = 'M0 6C-5 3.6-7.4-2.6-3.3-6C-2.1-6.8-1-6 0-4.7C1-6 2.1-6.8 3.3-6C7.4-2.6 5 3.6 0 6Z';

  function join(kit, pages, coloursOf) {
    const h = (tag, cls, text, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null && text !== '') e.textContent = text; e.append(...kids); return e; };
    const button = (cls, text, run, label) => { const b = h('button', cls, text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); if (run) b.addEventListener('click', run); return b; };
    const svg = (tag, attrs) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
    const glyph = name => { const s = svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }); s.append(svg('path', { d: PATHS[name] })); return s; };
    const set = (e, text) => { if (e.textContent !== text) e.textContent = text; };
    const clock = at => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const when = at => (new Date(at).toDateString() === new Date().toDateString() ? '' : new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' ') + clock(at);

    const style = h('style', '', CSS); style.id = 'ven-map'; document.head.append(style);

    let crews = [], snap = null, base = null, told = '', picked = '', chat = '', side = null, raf = 0, left = false, watched = false, width = 0, height = 0, touched = false, shape = '', onStage = '', size = { w: 0, h: 0 };
    let accent = '';
    const view = { x: 0, y: 0, k: 1 }, nodes = new Map(), items = new Map(), colours = new Map(), flights = [], arrived = [];

    // ---- what is on the page for good: a redraw only changes what differs
    const select = h('select'); select.setAttribute('aria-label', 'Which chat’s crew'); select.dataset.control = 'vm-chat';
    const sum = h('div', 'vm-sum'), toBoard = button('vm-btn vm-only', 'Board', () => { root.classList.toggle('vm-open'); closeSide(); }); toBoard.dataset.control = 'vm-board';
    const head = h('div', 'vm-head', '', select, sum, toBoard);
    const links = svg('svg'), over = svg('svg'), you = h('div', 'vm-you', '', glyph('you'), h('span', '', 'You')), youLink = svg('path', { class: 'vm-link' });
    const world = h('div', 'vm-world'); links.append(youLink); world.append(links, you, over);
    const zoomText = h('output'), zoom = h('div', 'vm-zoom', '', button('', '−', () => zoomBy(.8), 'Zoom out'), zoomText, button('', '+', () => zoomBy(1.25), 'Zoom in'), button('', 'Fit', () => { touched = false; fit(true); }));
    const mini = h('canvas', 'vm-mini'); mini.width = 264; mini.height = 168; mini.setAttribute('aria-label', 'Small map');
    const stage = h('div', 'vm-stage', '', world, zoom, mini); stage.tabIndex = 0; stage.dataset.control = 'vm-stage'; stage.setAttribute('aria-label', 'Crew map. Arrows move, plus and minus zoom, 0 fits.');
    const open = h('p', 'vm-dim'), list = h('div', 'vm-list'), shut = button('vm-btn vm-only', 'Close', () => root.classList.remove('vm-open'));
    const board = h('div', 'vm-board', '', h('div', 'vm-title', '', h('h3', '', 'Board'), shut), list);
    const body = h('div', 'vm-body', '', stage, board), empty = h('div', 'vm-empty', '', h('h2'), h('p'));
    const aside = h('div', 'vm-side'); aside.hidden = true; aside.setAttribute('role', 'dialog');
    const root = h('div', 'vmap', '', head, body, empty, aside);

    // ---- the data
    // The list knows what a chat is called and whether it still runs; the rest is in its crew.
    function current() {
      const entry = snap?.chat === chat && crews.find(c => c.chat === chat);
      return entry ? { ...snap, title: entry.title, live: entry.live } : null;
    }
    // The first crew that comes after asking for it is where news is counted from: what happened unseen does not fly in.
    function say(id) { if (told !== id) { told = id; base = null; kit.send({ do: 'crew', id }); } }
    const ordered = () => [...crews].sort((a, b) => (b.live === true) - (a.live === true) || b.at - a.at);
    // Nobody works in a chat whose engine is gone, and a long silence is not work.
    function stateOf(crew, m, lead) {
      let state = m.state;
      if (crew.live === false && (state === 'working' || state === 'waiting')) state = 'stopped';
      if (!lead && state === 'working' && m.since && Date.now() - m.since > SILENT) return { state: 'silent', word: `Silent for ${Math.floor((Date.now() - m.since) / 60000)} min` };
      return { state, word: WORDS[state] || state };
    }
    // Whose parent is unknown, or goes round in a circle, stands under the lead: nobody is left out.
    function tree(crew) {
      const by = new Map(crew.members.map(m => [m.id, m])), kids = new Map([['', []]]), up = new Map();
      for (const m of crew.members) {
        let p = m.parent, hops = 0;
        while (p != null && by.has(p) && p !== m.id && hops++ < 60) p = by.get(p).parent;
        const parent = p == null && by.has(m.parent) ? m.parent : '';
        up.set(m.id, parent); if (!kids.has(parent)) kids.set(parent, []); kids.get(parent).push(m.id);
      }
      return { kids, up };
    }

    // ---- layout: the children of a level stand in 1 to 6 columns or all side by side; what shows largest wins
    // Sizes are worked out once each, from the leaves up, and then placed from: measuring again at every level doubles.
    function sizeUp(t, id, depth, cols, sizes) {
      const kids = t.kids.get(id) || [];
      let size = { w: W, h: H, columns: [], row: false };
      if (kids.length) {
        const n = Math.min(cols[Math.min(depth, cols.length - 1)], kids.length), inner = kids.map(k => sizeUp(t, k, depth + 1, cols, sizes));
        const row = n > 1 && n === kids.length, columns = Array.from({ length: n }, () => ({ kids: [], w: 0, h: -SY }));
        inner.forEach((s, i) => { const c = columns[i % n]; c.kids.push(kids[i]); c.w = Math.max(c.w, (row ? 0 : IN) + s.w); c.h += s.h + SY; });
        size = n === 1 ? { w: Math.max(W, columns[0].w), h: H + SY + columns[0].h, columns, row }
          : { w: Math.max(W, columns.reduce((sum, c) => sum + c.w, GX * (n - 1))), h: H + GY + Math.max(...columns.map(c => c.h)), columns, row };
      }
      sizes.set(id, size); return size;
    }
    function place(sizes, id, x, y, out) {
      const { w, columns, row } = sizes.get(id);
      if (columns.length < 2) {
        out.set(id, { x, y }); let cy = y + H + SY;
        for (const k of columns[0]?.kids || []) { place(sizes, k, x + IN, cy, out); out.get(k).trunk = x + 14; cy += sizes.get(k).h + SY; }
        return;
      }
      const mid = x + w / 2;
      out.set(id, { x: mid - W / 2, y });
      let cx = mid - (columns.reduce((sum, c) => sum + c.w, GX * (columns.length - 1))) / 2;
      for (const column of columns) {
        let cy = y + H + GY;
        for (const k of column.kids) { place(sizes, k, cx + (row ? 0 : IN), cy, out); if (!row) out.get(k).bus = cx + 14; cy += sizes.get(k).h + SY; }
        cx += column.w + GX;
      }
    }
    function layout() {
      const crew = current(); if (!crew || !stage.clientWidth) return;
      const t = tree(crew), levels = id => Math.max(0, ...(t.kids.get(id) || []).map(k => 1 + levels(k))), deep = Math.min(3, Math.max(1, levels('')));
      const roomW = stage.clientWidth, roomH = stage.clientHeight, choices = [1, 2, 3, 4, 5, 6, 99];
      let ways = [[]];
      for (let d = 0; d < deep; d++) ways = ways.flatMap(w => choices.map(c => [...w, c]));
      let best = null;
      for (const cols of ways) {
        const s = sizeUp(t, '', 0, cols, new Map()), k = Math.min(1, (roomW - 32) / s.w, (roomH - 82) / (s.h + YOU + 24)), fills = k * k * s.w * s.h;
        if (!best || k > best.k * 1.08 || k > best.k * .92 && fills > best.fills) best = { k, fills, cols };
      }
      const out = new Map(), sizes = new Map(), s = sizeUp(t, '', 0, best.cols, sizes);
      place(sizes, '', 0, YOU + 24, out);
      size = { w: s.w, h: s.h + YOU + 24 };
      for (const [id, p] of out) {
        const n = nodes.get(id); if (!n) continue;
        n.x = p.x; n.y = p.y; n.el.style.left = p.x + 'px'; n.el.style.top = p.y + 'px';
        if (!id) continue;
        const a = out.get(t.up.get(id)), mid = p.y + H / 2;
        const d = p.trunk != null ? `M${p.trunk} ${a.y + H}V${mid - 10}q0 10 10 10H${p.x}`
          : p.bus != null ? `M${a.x + W / 2} ${a.y + H}v${GY / 4}q0 ${GY / 4} ${p.bus < a.x + W / 2 ? -12 : 12} ${GY / 4}H${p.bus}V${mid - 10}q0 10 10 10H${p.x}`
            : `M${a.x + W / 2} ${a.y + H}C${a.x + W / 2} ${a.y + H + GY * .65} ${p.x + W / 2} ${p.y - GY * .65} ${p.x + W / 2} ${p.y}`;
        if (n.link.getAttribute('d') !== d) n.link.setAttribute('d', d);
      }
      const lead = out.get(''), x = lead.x + W / 2;
      you.style.left = x - 52 + 'px'; you.style.top = '0px'; youLink.setAttribute('d', `M${x} ${YOU}V${lead.y}`);
      if (touched) apply(); else home();
    }

    // ---- the camera
    function apply() {
      const k = view.k, level = k >= .72 ? '' : k >= .42 ? ' mid' : ' far';
      world.style.transform = `translate(${view.x}px,${view.y}px) scale(${k})`; world.style.setProperty('--vm-k', 1 / k);
      if (world.className !== 'vm-world' + level) world.className = 'vm-world' + level;
      set(zoomText, Math.round(k * 100) + '%');
      drawMini(); wake();
    }
    const fitted = () => Math.min(1, (stage.clientWidth - 24) / size.w, (stage.clientHeight - 76) / size.h);
    function fit() {
      const k = Math.max(.12, fitted());
      Object.assign(view, { k, x: (stage.clientWidth - size.w * k) / 2, y: Math.max(10, (stage.clientHeight - 56 - size.h * k) / 2) }); apply();
    }
    // Everything, unless that would be too small to read: then the top, at reading size.
    function home() {
      if (!stage.clientWidth) return;
      if (fitted() >= .72) return fit();
      const k = Math.max(.8, Math.min(1, (stage.clientWidth - 16) / size.w)), lead = nodes.get('');
      Object.assign(view, { k, x: size.w * k > stage.clientWidth ? stage.clientWidth / 2 - (lead.x + W / 2) * k : (stage.clientWidth - size.w * k) / 2, y: 12 });
      if (size.w * k > stage.clientWidth && lead.x * k < stage.clientWidth / 2) view.x = 8 - lead.x * k + Math.max(0, (stage.clientWidth - W * k) / 2 - 8);
      apply();
    }
    function zoomBy(f, cx = stage.clientWidth / 2, cy = stage.clientHeight / 2) {
      touched = true;
      const k = Math.max(.12, Math.min(1.8, view.k * f)), r = k / view.k;
      Object.assign(view, { k, x: cx - (cx - view.x) * r, y: cy - (cy - view.y) * r }); apply();
    }
    const move = (dx, dy) => { touched = true; view.x += dx; view.y += dy; apply(); };
    function drawMini() {
      const out = view.x < -1 || view.y < -1 || view.x + size.w * view.k > stage.clientWidth + 1 || view.y + size.h * view.k > stage.clientHeight + 1;
      mini.hidden = !out || stage.clientWidth < 520; if (mini.hidden) return;
      const c = mini.getContext('2d'), f = Math.min(248 / size.w, 152 / size.h), ox = (264 - size.w * f) / 2, oy = (168 - size.h * f) / 2, ink = getComputedStyle(mini).color;
      c.clearRect(0, 0, 264, 168); c.fillStyle = ink; c.globalAlpha = .45;
      for (const n of nodes.values()) c.fillRect(ox + n.x * f, oy + n.y * f, Math.max(2, W * f), Math.max(2, H * f));
      c.globalAlpha = 1; c.strokeStyle = ink; c.lineWidth = 3;
      c.strokeRect(ox - view.x / view.k * f, oy - view.y / view.k * f, stage.clientWidth / view.k * f, stage.clientHeight / view.k * f);
    }
    mini.addEventListener('click', e => {
      const r = mini.getBoundingClientRect(), f = Math.min(248 / size.w, 152 / size.h), x = ((e.clientX - r.left) * 2 - (264 - size.w * f) / 2) / f, y = ((e.clientY - r.top) * 2 - (168 - size.h * f) / 2) / f;
      touched = true; view.x = stage.clientWidth / 2 - x * view.k; view.y = stage.clientHeight / 2 - y * view.k; apply();
    });

    // ---- cards
    function node(id, kind) {
      const state = h('div', 'vm-state', '', h('span')), canvas = h('canvas'); canvas.width = canvas.height = 112; canvas.setAttribute('aria-hidden', 'true');
      const name = h('b'), ai = h('span', 'vm-ai'), now = h('div', 'vm-now');
      const el = button('vm-node' + (id ? '' : ' vm-lead'), '', () => { if (id) openSide(id); else { kit.send({ do: 'chat', id: chat }); window.__ClaudePluginsV2?.close(); } });
      el.dataset.control = 'vm-node ' + id;
      el.append(h('div', 'vm-face', '', canvas, state), h('div', 'vm-text', '', name, ai, now));
      const link = id ? svg('path', { class: 'vm-link' }) : null; if (link) links.append(link);
      world.insertBefore(el, over);
      return { el, name, ai, now, state, canvas, link, x: 0, y: 0, kind, rig: null, sig: '', pose: '', drawn: false };
    }
    function fill(n, name, ai, now, s, label) {
      const sig = JSON.stringify([name, ai, now, s.state, s.word, label]);
      if (n.sig === sig) return;
      n.sig = sig;
      set(n.name, name); n.name.title = name; set(n.ai, ai); n.ai.hidden = !ai; set(n.now, now); n.now.title = now;
      n.el.className = `vm-node st-${s.state}${label ? ' vm-lead' : ''}`;
      n.el.setAttribute('aria-label', label || [name, ai, s.word, now].filter(Boolean).join('. '));
      n.state.replaceChildren(glyph(PATHS[s.state] ? s.state : 'expected'), h('span', '', s.word));
      if (n.pose !== s.state) { n.pose = s.state; n.rig?.pose(POSES[MOODS[s.state]] || POSES.calm); n.drawn = false; }
    }
    function cards() {
      const crew = current(), wanted = new Set(['', ...crew.members.map(m => m.id)]);
      for (const [id, n] of nodes) if (!wanted.has(id)) { n.el.remove(); n.link?.remove(); nodes.delete(id); }
      [...wanted].forEach((id, i) => { if (!nodes.has(id)) nodes.set(id, node(id, i)); });   // the same face every time it is opened
      fill(nodes.get(''), 'Your chat', '', crew.lead.now, stateOf(crew, crew.lead, true), 'Open the chat ' + crew.title);
      for (const m of crew.members) fill(nodes.get(m.id), m.name, m.ai, m.now || m.part, stateOf(crew, m));
    }

    // ---- the board and one member up close
    function entry(f) {
      const b = button('vm-item k-' + f.kind, '', () => b.setAttribute('aria-expanded', String(b.getAttribute('aria-expanded') !== 'true')));
      b.setAttribute('aria-expanded', 'false');
      b.append(h('small', '', '', h('b', '', f.name), `${KINDS[f.kind] || f.kind} · ${when(f.at)}${f.about ? ' · ' + f.about : ''}`), h('span', '', f.text));
      return b;
    }
    // Newest first. What is there stays as it is, so a finding that was opened stays open.
    function findings(into, rows, kept) {
      const key = f => f.n + ' ' + f.at, wanted = new Set(rows.map(key));
      for (const [n, e] of kept) if (!wanted.has(n)) { e.remove(); kept.delete(n); }
      let at = into.firstElementChild;
      for (const f of [...rows].sort((a, b) => b.n - a.n)) {
        let e = kept.get(key(f));
        if (!e) kept.set(key(f), e = entry(f));
        if (e === at) at = at.nextElementSibling; else into.insertBefore(e, at);
      }
    }
    function drawBoard() {
      const crew = current(), free = crew.jobs.filter(j => j.owner === null).map(j => j.task);
      findings(list, crew.findings, items);
      set(open, free.length ? 'Free to take: ' + free.join(', ') : crew.findings.length ? '' : 'Nothing on the board yet.');
      if (open.textContent) board.insertBefore(open, list); else open.remove();
    }
    const sideKept = new Map();
    const sideName = h('h3'), sideState = h('p', 'vm-dim'), sidePart = h('p'), sideNow = h('p'), sideJobs = h('div'), sideFound = h('div');
    const sideShut = button('vm-btn', 'Close', () => closeSide()); sideShut.dataset.control = 'vm-close';
    aside.append(h('div', 'vm-title', '', sideName, sideShut), h('div', 'vm-list', '', sideState, sidePart, sideNow, sideJobs, sideFound));
    function openSide(id) { side = id; sideKept.clear(); sideFound.replaceChildren(); root.classList.remove('vm-open'); drawSide(); sideShut.focus({ preventScroll: true }); }
    function closeSide() { if (side === null) return; const n = nodes.get(side); side = null; aside.hidden = true; n?.el.focus({ preventScroll: true }); }
    function drawSide() {
      const crew = current(), m = side !== null && crew?.members.find(x => x.id === side);
      if (!m) { side = null; aside.hidden = true; return; }
      aside.hidden = false; aside.setAttribute('aria-label', m.name);
      set(sideName, m.name); set(sideState, [stateOf(crew, m).word, m.ai].filter(Boolean).join(' · '));
      set(sidePart, m.part); set(sideNow, m.now && m.now !== m.part ? 'Now: ' + m.now : ''); sideNow.hidden = !sideNow.textContent;
      const jobs = crew.jobs.filter(j => j.owner === m.id).map(j => j.task), sig = JSON.stringify(jobs);
      if (sideJobs.dataset.sig !== sig) { sideJobs.dataset.sig = sig; sideJobs.replaceChildren(...(jobs.length ? [h('h3', '', 'Jobs'), ...jobs.map(j => h('p', '', j))] : [])); }
      const own = crew.findings.filter(f => f.by === m.id);
      if (!sideFound.firstElementChild) sideFound.append(h('h3', '', 'Findings'), h('div'));
      sideFound.hidden = !own.length; findings(sideFound.lastElementChild, own, sideKept);
    }

    // ---- what arrived: petals go along the lines, from whoever handed over, and to whoever got a job
    function notice(crew) {
      const was = base?.chat === crew.chat && base, jobs = new Map(crew.jobs.map(j => [j.id, j.owner])), last = Math.max(0, ...crew.findings.map(f => f.n));
      base = { chat: crew.chat, jobs, last };
      if (!was || !root.isConnected) return;
      for (const f of crew.findings) if (f.n > was.last && f.kind === 'handover' && f.by) arrived.push({ id: f.by, up: true });
      for (const [id, owner] of jobs) if (owner && was.jobs.get(id) !== owner) arrived.push({ id: owner, up: false });
    }
    function fly() {
      for (const { id, up } of arrived.splice(0, 12)) {
        const n = nodes.get(id);
        if (!n?.link || !kit.moving()) continue;
        const petal = svg('path', { d: PETAL, class: 'vm-petal' }); over.append(petal);
        flights.push({ petal, link: n.link, up, start: performance.now() });
      }
    }

    // ---- faces and petals, a few milliseconds of each frame
    function visible(n) {
      const x = view.x + n.x * view.k, y = view.y + n.y * view.k;
      return x + W * view.k > 0 && y + H * view.k > 0 && x < stage.clientWidth && y < stage.clientHeight;
    }
    let next = 0;
    function tick(now) {
      raf = 0;
      if (left || !root.isConnected) { for (const f of flights.splice(0)) f.petal.remove(); return; }
      for (let i = flights.length - 1; i >= 0; i--) {
        const f = flights[i], t = Math.min(1, Math.max(0, (now - f.start) / 1100)), long = f.link.getTotalLength(), eased = t * t * (3 - 2 * t), at = f.link.getPointAtLength(long * (f.up ? 1 - eased : eased));
        f.petal.setAttribute('transform', `translate(${at.x} ${at.y}) rotate(${t * 400}) scale(${Math.min(3, 1.3 / view.k)})`);
        if (t >= 1) { f.petal.remove(); flights.splice(i, 1); }
      }
      let more = flights.length > 0;
      if (view.k >= .42) {
        const shown = [...nodes.values()].filter(visible), began = performance.now(), moves = kit.moving() && document.hasFocus();
        const due = shown.filter(n => !n.drawn), lively = moves ? shown.filter(n => n.drawn && n.pose === 'working') : [];
        for (const n of due) {
          if (performance.now() - began > 6) break;
          if (!n.rig) {
            const key = n.kind * 47;
            if (!colours.has(key)) colours.set(key, coloursOf(accent, key));
            n.rig = spiritOn(n.canvas, colours.get(key), n.kind, POSES[MOODS[n.pose]] || POSES.calm);
          }
          n.rig.settle(); n.drawn = n.rig.draw(1);
        }
        for (let i = 0; i < lively.length && performance.now() - began < 7; i++) lively[next++ % lively.length].rig.draw(now / 1000);
        more ||= lively.length > 0 || shown.some(n => !n.drawn);
      }
      if (more) wake();
    }
    function wake() { if (!raf && !left) raf = requestAnimationFrame(tick); }

    // ---- everything that changed since the last time
    function draw() {
      const now = kit.accent();
      if (now !== accent) { accent = now; colours.clear(); for (const n of nodes.values()) { n.rig = null; n.drawn = false; } }
      queueMicrotask(settle);   // the panel puts it into the page right after this, and only there is it shown and has a size
      const all = ordered();
      chat = (all.find(c => c.chat === picked) || all[0])?.chat || '';
      say(chat);
      const crew = current();
      head.hidden = !all.length; body.hidden = !crew; empty.hidden = !!crew;
      if ((crew ? chat : '') !== onStage) {
        onStage = crew ? chat : '';
        for (const n of nodes.values()) { n.el.remove(); n.link?.remove(); }
        nodes.clear(); items.clear(); list.replaceChildren(); side = null; aside.hidden = true; touched = false; arrived.length = 0;
        for (const f of flights.splice(0)) f.petal.remove();
      }
      const options = JSON.stringify(all.map(c => [c.chat, c.live === false ? `${c.title} · ended ${when(c.at)}` : c.title]));
      if (select.dataset.sig !== options) { select.dataset.sig = options; select.replaceChildren(...JSON.parse(options).map(([v, t]) => new Option(t, v))); }
      select.value = chat; select.hidden = all.length < 2;
      if (!crew) {
        set(empty.firstChild, all.length ? '' : 'No crew yet');
        set(empty.lastChild, all.length ? 'Loading the crew' : 'Ask Claude for a crew in a new chat. Who works on what then shows here.');
        sum.textContent = '';
        return root;
      }
      const working = crew.members.filter(m => stateOf(crew, m).state === 'working').length;
      set(sum, crew.live === false ? `Ended ${when(crew.at)}` : `${working} of ${crew.members.length} working`);
      cards(); drawBoard(); drawSide();
      return root;
    }
    select.addEventListener('change', () => { picked = select.value; kit.redraw(); });

    // The room the panel gives decides how it stands.
    function measure() {
      const w = stage.clientWidth, ht = stage.clientHeight;
      if (!w || !ht || w === width && ht === height) return false;
      width = w; height = ht; touched = false; return true;
    }
    function widen() { if (root.clientWidth) root.classList.toggle('vm-narrow', root.clientWidth < 720); }
    function settle() {
      if (left || !root.isConnected) return;
      listen();
      const crew = current();
      if (!crew) return;
      widen(); const resized = measure(), form = JSON.stringify([chat, ...crew.members.map(m => [m.id, m.parent])]);
      if (resized || form !== shape) { shape = form; layout(); } else { drawMini(); wake(); }
      fly();
    }
    // Sizes also tell when the tab is left or the panel closed: a redraw of the panel puts the map back before this runs.
    const room = new ResizeObserver(() => { if (!root.isConnected) quiet(); else { widen(); if (measure() && current()) layout(); } });
    function listen() {
      if (watched) return;
      watched = true; room.observe(root); room.observe(stage); addEventListener('keydown', key, true);
    }
    function quiet() {
      watched = false; width = height = 0; room.disconnect(); removeEventListener('keydown', key, true); say('');
    }

    // Drag, pinch, wheel and keys.
    const down = new Map(); let far = 0, pinch = 0;
    const at = e => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    stage.addEventListener('pointerdown', e => { if (e.target.closest('.vm-zoom,.vm-mini')) return; if (!down.size) far = 0; down.set(e.pointerId, at(e)); });
    stage.addEventListener('pointermove', e => {
      if (!down.has(e.pointerId)) return;
      const was = down.get(e.pointerId), now = at(e); down.set(e.pointerId, now); far += Math.hypot(now[0] - was[0], now[1] - was[1]);
      if (far > 6 && !stage.hasPointerCapture(e.pointerId)) stage.setPointerCapture(e.pointerId);
      if (down.size === 2) { const [a, b] = [...down.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoomBy(d / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); pinch = d; far = 99; }
      else if (far > 6) move(now[0] - was[0], now[1] - was[1]);
    });
    const up = e => { down.delete(e.pointerId); pinch = 0; };
    stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
    stage.addEventListener('click', e => { if (far > 6 && e.detail) { e.stopPropagation(); e.preventDefault(); } }, true);
    stage.addEventListener('wheel', e => { e.preventDefault(); zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0016)), ...at(e)); }, { passive: false });
    stage.addEventListener('scroll', () => { stage.scrollTop = stage.scrollLeft = 0; });
    stage.addEventListener('focusin', e => {
      const n = [...nodes.values()].find(x => x.el === e.target);
      if (n && e.target.matches(':focus-visible') && !visible(n)) move(stage.clientWidth / 2 - (n.x + W / 2) * view.k - view.x, stage.clientHeight / 2 - (n.y + H / 2) * view.k - view.y);
    });
    // The panel keeps keys to itself at the window, so this listens there too, and only for keys typed into the map.
    const key = e => {
      if (!stage.contains(document.activeElement)) return;
      const step = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] }[e.key];
      if (step) move(...step); else if (e.key === '+' || e.key === '=') zoomBy(1.25); else if (e.key === '-') zoomBy(.8); else if (e.key === '0') { touched = false; fit(); } else return;
      e.preventDefault();
    };

    pages.set('crewmap', { title: 'Map', draw });
    return {
      take(status) {
        // What comes with the bots lists the crews only while Crews are on.
        if (status.crews) crews = status.crews;
        if (status.crew) { snap = status.crew; if (snap.chat === chat) notice(snap); }
        if (watched && !root.isConnected) quiet();   // closing the panel tells nobody
      },
      leave() {
        if (left) return;
        left = true; cancelAnimationFrame(raf); raf = 0; room.disconnect(); removeEventListener('keydown', key, true); flights.length = 0;
        pages.delete('crewmap'); root.remove(); style.remove(); nodes.clear(); crews = []; snap = null;
      },
    };
  }
  return { join };
})();
