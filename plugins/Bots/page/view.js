// The Bots page of the panel, and the small card in a chat. Both draw what `status()` of the Bots plugin says and send commands.
//   kit   { el, icon(name, size), send(command), moving(), accent() } from who shows it
const VenclaveBots = (() => {
  const CSS = `:is(#venclave,#ven-bots){
  .b-page{grid-column:1/-1;display:grid;grid-template-columns:284px minmax(0,1fr);gap:18px;align-items:start;font-size:14px;line-height:20px}
  .b-page button,.b-card button{cursor:pointer;color:inherit;font:inherit} .b-page :is(button,input,select):focus-visible,.b-card button:focus-visible{outline:2px solid var(--v-accent);outline-offset:2px}
  .b-home{display:flex;flex-direction:column;align-items:stretch;padding:0 16px 14px;border-radius:16px;box-shadow:inset 0 0 0 1px var(--v-line);background:linear-gradient(#ffffff0a,#ffffff03);overflow:hidden}
  .b-face{display:block;align-self:center;width:206px;height:206px;margin:-10px 0 -24px} .b-letter{align-self:center;flex:none}
  .b-home h2{margin:0;font-size:21px;line-height:27px;font-weight:650;letter-spacing:-.01em;text-align:center} .b-now{margin:2px 0 0;color:var(--v-dim);text-align:center;min-height:20px} .b-now.b-bad{color:#ff9d9d}
  .b-acts{display:flex;align-items:center;gap:12px;margin:14px 0 0} .b-btn{height:34px;padding:0 14px;border:0;border-radius:10px;font-weight:550!important;font-size:13.5px!important;background:var(--v-hover)} .b-btn:hover{filter:brightness(1.12)} .b-btn:disabled{opacity:.5;cursor:default}
  .b-go{background:var(--v-accent);color:var(--b-ink)!important} .b-acts .b-go{flex:1}
  .b-switch{display:flex;align-items:center;gap:8px;border:0;background:none;padding:0;font-size:13.5px!important} .b-switch i{position:relative;width:38px;height:22px;border-radius:11px;background:var(--v-hover);box-shadow:inset 0 0 0 1px var(--v-line);transition:background .16s} .b-switch i:before{content:"";position:absolute;left:3px;top:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .2s cubic-bezier(.3,1.3,.5,1)} .b-switch[aria-checked=true] i{background:var(--v-accent)} .b-switch[aria-checked=true] i:before{transform:translateX(16px)}
  .b-set{margin-top:14px;padding-top:10px;border-top:1px solid var(--v-line)} .b-set h3,.b-day{margin:0 0 6px;font-size:12.5px;line-height:18px;font-weight:600;color:var(--v-dim)}
  .b-watches{max-height:180px;overflow:auto} .b-watches h3{margin-top:6px}
  .b-proj{display:flex;align-items:center;gap:8px;height:30px;font-size:13.5px} .b-proj span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .b-x{display:grid;place-items:center;width:24px;height:24px;border:0;border-radius:7px;background:none;color:var(--v-dim)!important} .b-x:hover{background:var(--v-hover);color:var(--v-text)!important}
  .b-add{display:flex;gap:6px;margin-top:4px} .b-in{flex:1;min-width:0;height:34px;padding:0 11px;border:0;border-radius:10px;background:#0000002e;box-shadow:inset 0 0 0 1px var(--v-line);color:inherit;font:inherit;font-size:13.5px} .b-in::placeholder{color:var(--v-dim)}
  .b-often{display:flex;justify-content:space-between;align-items:center;margin-top:10px;font-size:13.5px} .b-often select{max-width:178px;text-overflow:ellipsis;height:30px;padding:0 8px;border:0;border-radius:9px;background:var(--v-hover);color:inherit;font:inherit} .b-often option{background:#222;color:#eee}
  .b-del{margin-top:8px;border:0;background:none;padding:4px 0;color:var(--v-dim)!important;font-size:13px!important;text-align:left} .b-del:hover{color:#ff9d9d!important} .b-sure{display:flex;gap:8px;align-items:center;margin-top:12px;font-size:13px} .b-sure span{flex:1}
  .b-who{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px} .b-tab{display:flex;align-items:center;gap:7px;height:42px;padding:0 13px 0 5px;border:0;border-radius:13px;background:none;box-shadow:inset 0 0 0 1px var(--v-line);font-size:13.5px!important;font-weight:550!important} .b-tab[aria-pressed=true],.b-tab:hover{background:var(--v-hover)} .b-tab canvas{width:40px;height:40px;margin:-3px 0 0} .b-tab.b-new{padding:0 13px;color:var(--v-dim)!important} .b-tab.b-off canvas{opacity:.6}
  .b-count{min-width:18px;padding:0 5px;border-radius:9px;background:var(--v-accent);color:var(--b-ink);font-size:11.5px;line-height:18px;text-align:center}
  .b-line{position:relative;display:grid;grid-template-columns:30px minmax(0,1fr) auto;gap:12px;padding:0 0 18px} .b-line:not(:last-child):before{content:"";position:absolute;left:14.5px;top:33px;bottom:3px;width:1px;background:var(--v-line)}
  .b-dot{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;background:color-mix(in srgb,var(--v-accent) 22%,transparent);color:color-mix(in srgb,var(--v-accent) 60%,var(--v-text))} .b-dot.b-quiet{background:var(--v-hover);color:var(--v-dim)} .b-dot.b-bad{background:#e5484d2e;color:#ff8f8f}
  .b-line b{display:block;font-weight:600} .b-line p{margin:0;font-size:13px;line-height:19px;color:var(--v-dim);overflow-wrap:anywhere} .b-line time{font-size:12.5px;color:var(--v-dim)} .b-line .b-do{display:flex;gap:8px;margin-top:8px} .b-do .b-btn{height:29px;padding:0 12px;font-size:13px!important}
  .b-write{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--v-line);border-radius:14px}
  .b-write textarea{flex:1;min-width:0;background:none;color:var(--v-text);font:inherit;resize:vertical;border:0} .b-line b{overflow-wrap:anywhere}
  .b-said{margin:3px 0 0;font-size:14px;line-height:21px;overflow-wrap:anywhere} .b-said>*{margin:0 0 9px!important;color:var(--v-text)!important;font-size:inherit!important;line-height:inherit!important} .b-said>:last-child{margin:0!important} .b-said ul{padding-left:18px;list-style:disc}
  .b-said b{display:inline!important} .b-said code{padding:1px 5px;border-radius:5px;background:var(--v-hover);font:12.5px/18px ui-monospace,Consolas,monospace} .b-said.b-long{max-height:189px;overflow:hidden;-webkit-mask:linear-gradient(#000 60%,transparent);mask:linear-gradient(#000 60%,transparent)}
  .b-hint{margin:6px 0 0;padding:11px 14px;border-radius:12px;background:#ffffff08;font-size:13px;line-height:19px;color:var(--v-dim)} .b-hint q{color:var(--v-text)}
  .b-first{grid-column:1/-1;display:flex;flex-direction:column;align-items:center;max-width:480px;margin:0 auto;text-align:center} .b-first .b-face{width:250px;height:250px} .b-first h2{margin:0;font-size:25px;line-height:32px;font-weight:650} .b-first>p{margin:6px 0 0;color:var(--v-dim)} .b-first .b-in{flex:none} .b-first form{display:flex;flex-direction:column;gap:8px;width:100%;margin-top:18px;text-align:left} .b-first label{font-size:13px;color:var(--v-dim)}
  .b-pick{display:flex;flex-wrap:wrap;gap:6px} .b-chip{height:29px;padding:0 12px;border:0;border-radius:15px;background:var(--v-hover);font-size:13px!important} .b-chip[aria-pressed=true]{background:var(--v-accent);color:var(--b-ink)!important} .b-first .b-go{height:38px;margin-top:6px} .b-oops{color:#ff9d9d;font-size:13px;margin:6px 0 0!important} .b-oops:empty{display:none}
  .b-card{width:330px;padding:12px 14px 14px;border-radius:18px;font-size:13.5px;line-height:19px} .b-top{display:flex;align-items:center;gap:10px} .b-top .b-face{width:76px;height:76px;margin:-8px -4px -6px -8px} .b-top div{flex:1;min-width:0} .b-top b{display:block;font-size:15px} .b-top .b-now{text-align:left;font-size:13px;margin:0}
  .b-few{margin:10px 0 0;padding:4px 0;border-top:1px solid var(--v-line)} .b-few button{display:grid;grid-template-columns:22px minmax(0,1fr) auto;gap:8px;align-items:center;width:100%;padding:7px 6px;border:0;border-radius:9px;background:none;text-align:left} .b-few button:hover{background:var(--v-hover)} .b-few span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .b-few time{font-size:12px;color:var(--v-dim)} .b-few .b-none{padding:9px 6px;color:var(--v-dim)} .b-feet{display:flex;gap:8px;margin-top:8px} .b-feet .b-btn{flex:1}
  @media(max-width:760px){.b-page{grid-template-columns:1fr}} @media(prefers-reduced-motion:reduce){.b-switch i,.b-switch i:before{transition:none}} }`;   // inside an id, or the panel's rule for plain buttons wins
  const PATHS = { pr: 'M6 9v12M18 15V9a3 3 0 0 0-3-3h-4m0 0 3-3m-3 3 3 3M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm12 12a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', bad: 'M18 6 6 18M6 6l12 12', ok: 'M20 6 9 17l-5-5', skip: 'm6 17 5-5-5-5M13 17l5-5-5-5', issue: 'M12 8v4m0 4h.01M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', plus: 'M5 12h14M12 5v14' };
  const KINDS = { 'New PR': ['pr', '', 'New pull request'], 'New issue': ['issue', '', 'New issue'], 'Failed run': ['bad', 'b-bad', 'A check failed'], Skipped: ['skip', 'b-quiet', 'Skipped'], 'PR activity': ['pr', 'b-quiet', 'PR activity'] };
  let choosing;
  const faces = new Map(); let frame = 0, open = '', sure = '', making = false, picked = new Set(), typed = '', draft = '', wrong = '', whole = '';

  const h = (tag, cls, text, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; e.append(...kids); return e; };
  const press = (cls, text, run, more) => { const b = h('button', cls, text); b.type = 'button'; b.addEventListener('click', run); for (const k in more || {}) b.setAttribute(k, more[k]); return b; };
  const icon = (name, size = 15) => { const e = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(e.namespaceURI, 'path'); p.setAttribute('d', PATHS[name]); e.append(p); for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) e.setAttribute(k, v); return e; };
  const short = project => project.split('/')[1] || project;
  const clock = at => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const day = at => { const d = new Date(at), n = new Date(), y = new Date(n); y.setDate(n.getDate() - 1); return d.toDateString() === n.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : d.toLocaleDateString([], { day: 'numeric', month: 'long' }); };

  function saying(b, now = Date.now()) {
    if (b.trouble) return b.trouble;
    if (b.state === 'looking') return b.about ? `Looking at ${b.about}` : 'Looking';
    const m = Math.max(1, Math.round((b.next - now) / 60000));
    const n = b.waitingItems;
    const status = n ? `${n} ${n === 1 ? 'item waits' : 'items wait'} until the chat is free` : !b.on ? 'Off' : b.next ? `next look in ${m} min` : 'Waiting';
    return [b.about, status].filter(Boolean).join(' · ');
  }
  const moodOf = b => b.trouble ? POSES.worried : b.state === 'looking' ? POSES.curious : b.news ? (b.found[0]?.kind === 'Failed run' ? POSES.worried : POSES.happy) : b.on ? POSES.calm : POSES.asleep;

  function coloursOf(accent, turn) {
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }), rgb = v => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map(x => x / 255); };
    const [r, g, b] = rgb(accent), M = Math.max(r, g, b), d = M - Math.min(r, g, b), hue = (!d ? 270 : 60 * (M === r ? (g - b) / d + 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4)) + turn, rich = d ? 1 : .15;
    return { col: rgb(`hsl(${hue} ${88 * rich}% 74%)`), deep: rgb(`hsl(${hue - 8} ${62 * rich}% 32%)`), leaf: [.36, .66, .44] };
  }
  // A face stays the same one while the page is drawn anew, so he moves on from where he is.
  function face(kit, b, size, at, lively) {
    const key = at + b.id, accent = kit.accent(); let f = faces.get(key);
    if (!f || f.accent !== accent) {
      const canvas = h('canvas', 'b-face'); canvas.width = canvas.height = Math.round(size * Math.min(2, devicePixelRatio * 1.5)); canvas.setAttribute('aria-hidden', 'true');
      const rig = spiritOn(canvas, coloursOf(accent, (b.kind || 0) * 47), b.kind || 0, moodOf(b));
      if (!rig) { const e = h('span', 'b-letter', b.name[0].toUpperCase()), d = size > 150 ? 84 : Math.round(size * .74); e.style.cssText = `width:${d}px;height:${d}px;font-size:${Math.round(d * .42)}px;margin:${size > 150 ? '28px 0 14px' : 0}`; return e; }
      f = { canvas, rig, accent, lively, drawn: false }; faces.set(key, f);
    }
    f.lively = lively; f.rig.pose(moodOf(b)); f.fresh = true; if (!lively) f.drawn = false;
    return f.canvas;
  }
  function run(kit) {
    cancelAnimationFrame(frame); let before = 0;
    const tick = now => {
      let live = false;
      for (const [key, f] of faces) {
        if (!f.canvas.isConnected) { if (!f.fresh) faces.delete(key); f.fresh = false; continue; }
        if (f.lively && kit.moving()) { live = true; if (document.hasFocus() && now - before > 14) f.rig.draw(now / 1000); continue; }
        if (!f.drawn) { f.rig.settle(); f.drawn = f.rig.draw(1); live ||= !f.drawn; }
      }
      if (now - before > 14) before = now;
      if (live) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  }

  const toggle = (kit, b) => { const e = press('b-switch', '', () => kit.send({ do: 'turn', id: b.id, on: !b.on }), { role: 'switch', 'aria-checked': String(b.on), 'aria-label': `${b.name} is on`, 'data-control': 'on ' + b.id }); e.append(b.on ? 'On' : 'Off', h('i')); return e; };
  const lookNow = (kit, b, cls) => { const e = press(cls, b.state === 'looking' ? 'Looking' : 'Look now', () => kit.send({ do: 'look', id: b.id }), { 'data-control': 'look ' + b.id }); e.disabled = b.state === 'looking' || !b.canLook; return e; };

  function form(kit, status, first) {
    const box = h('form'), go = h('button', 'b-btn b-go', first ? 'Start watching' : 'Add bot'), name = h('input', 'b-in'), more = h('input', 'b-in');
    go.type = 'submit'; name.value = first ? 'Scout' : ''; name.maxLength = 24; name.placeholder = 'Name'; name.setAttribute('aria-label', 'Name'); name.dataset.control = 'name';
    more.value = typed; more.placeholder = 'owner/name'; more.setAttribute('aria-label', 'Project'); more.dataset.control = 'project'; more.addEventListener('input', () => { typed = more.value; });
    const chips = h('div', 'b-pick', '', ...(status.mine || []).map(p => { const c = press('b-chip', short(p), () => { picked.has(p) ? picked.delete(p) : picked.add(p); c.setAttribute('aria-pressed', String(picked.has(p))); }, { 'aria-pressed': String(picked.has(p)), title: p }); return c; }));
    if (!first) box.append(h('label', '', 'What is it called?'), name);
    box.append(h('label', '', (status.mine || []).length ? 'Which projects? Pick yours, or type another.' : 'Which GitHub project?')); if (chips.childElementCount) box.append(chips); box.append(more, go);
    box.addEventListener('submit', e => { e.preventDefault(); const projects = [...picked, ...typed.split(/[\s,]+/)].map(p => p.replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '')).filter(Boolean); if (!projects.length) { wrong = 'Pick a project, or type one like owner/name.'; kit.redraw(); return; } kit.send({ do: 'add', name: name.value.trim() || 'Scout', projects, minutes: 10 }, id => { done(); open = id; }); });
    return box;
  }
  // A bot's answer as an AI writes it: paragraphs, lists, bold and code. Only text is ever put into the page.
  const inline = (e, text) => { for (const part of text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/)) { const [, bold, code] = /^(?:\*\*(.+)\*\*|`(.+)`)$/.exec(part) || []; e.append(bold ? h('b', '', bold) : code ? h('code', '', code) : part); } return e; };
  function said(text) {
    const box = h('div', 'b-said'); let list;
    for (const block of text.trim().split(/\n\s*\n/)) {
      let p; list = null;
      for (const line of block.split('\n')) {
        const item = /^\s*(?:[-*]|\d+\.)\s+(.*)/.exec(line), head = /^\s*#{1,6}\s+(.*)/.exec(line);
        if (item) { if (!list) box.append(list = h('ul')); list.append(inline(h('li'), item[1])); p = null; continue; }
        list = null;
        if (head) { box.append(h('p', '', '', h('b', '', head[1].replace(/\*\*/g, '')))); p = null; continue; }
        if (p) p.append(h('br')); else box.append(p = h('p'));
        inline(p, line);
      }
    }
    return box;
  }
  const briefed = text => /^[^\S\r\n]*(?:#{1,6}[^\S\r\n]*)?(?:\*\*)?work brief\b/im.test(text || '');
  // What is for the person comes first, and what other AIs need stands under "## Details".
  function parts(text) {
    const at = /^[^\S\r\n]*#{1,6}[^\S\r\n]*\**details:?\**:?[^\S\r\n]*$/im.exec(text), first = at ? text.slice(0, at.index).trim() : text;
    return first && at ? { first, more: text.slice(at.index + at[0].length).trim() } : { first: at ? text.slice(at[0].length).trim() : text, more: '' };
  }
  function answer(kit, b, turn, index) {
    const key = turn ? b.id + ':' + index : b.id, result = turn ? turn.result || 'Working…' : b.result;
    const { first, more } = parts(result), all = whole === key, text = said(first), acts = [];
    const long = first.length > 560 || first.split('\n').length > 10;
    const usage = turn?.input != null && `${turn.model} · ${turn.input} tokens in, ${turn.output} out${turn.tools?.length ? ' · ' + turn.tools.join(', ') : ''}`;
    if (long && !all) text.classList.add('b-long');
    if (all && more) text.append(...said(more).childNodes);
    if (usage && all) text.append(h('p', '', usage));
    if (long || more || usage) acts.push(press('b-btn', more || usage ? all ? 'Hide details' : 'Details' : all ? 'Show less' : 'Show all', () => { whole = all ? '' : key; kit.redraw(); }, { 'data-control': 'answer ' + key }));
    if (result === b.result && briefed(result)) acts.push(press('b-btn', 'Use brief in chat', () => kit.send({ do: 'ask', id: b.id, brief: true })));
    return h('div', 'b-line', '', h('div', 'b-dot', '', icon('ok')), h('div', '', '', ...(turn ? [h('p', '', turn.why), h('b', '', turn.job)] : [h('b', '', `${b.name}'s last answer`)]), text, ...(acts.length ? [h('div', 'b-do', '', ...acts)] : [])));
  }
  const drafts = new Map();
  function write(kit, b) {
    const field = h('textarea');
    field.placeholder = `Write to ${b.name}`;
    field.setAttribute('aria-label', field.placeholder);
    field.maxLength = 2000;
    field.value = drafts.get(b.id) || '';
    const send = press('b-btn b-go', 'Send', () => {
      const job = field.value;
      send.disabled = true;
      kit.send({ do: 'write', id: b.id, job }, () => { if (drafts.get(b.id) === job) drafts.delete(b.id); });
    });
    send.disabled = !field.value.trim();
    field.oninput = () => { drafts.set(b.id, field.value); send.disabled = !field.value.trim(); };
    return h('div', 'b-write', '', field, send);
  }
  const done = () => { making = false; picked = new Set(); typed = ''; wrong = ''; };

  function page(kit, status) {
    const bots = status.bots;
    if (!bots.length || making) {
      const first = !bots.length, b = { id: ' new', name: 'Scout', kind: first ? 0 : bots.length, on: true, found: [], projects: [], news: first ? 1 : 0, state: 'waiting' };
      const it = h('div', 'b-page', '', h('div', 'b-first', '', face(kit, b, 250, 'page', true), h('h2', '', first ? 'Meet Scout' : 'New bot'),
        h('p', '', first ? 'He watches your GitHub projects and tells you about new pull requests, issues and failed checks. He uses no tokens.' : 'It watches other projects, with its own name and its own finds.'), form(kit, status, first), h('p', 'b-oops', wrong || kit.error || ''), ...(first ? [] : [press('b-del', 'Back', () => { done(); kit.redraw(); })])));
      run(kit); return it;
    }
    const b = bots.find(x => x.id === open) || bots[0]; open = b.id;
    const project = h('input', 'b-in'); project.placeholder = 'Add project or pull request'; project.value = draft; project.addEventListener('input', () => { draft = project.value; }); project.setAttribute('aria-label', 'Add a project or pull request'); project.dataset.control = 'more ' + b.id;
    const watch = b.watch || [];
    const add = h('form', 'b-add', '', project, h('button', 'b-btn', 'Add'));
    add.addEventListener('submit', e => {
      e.preventDefault();
      const p = project.value.trim();
      if (p) kit.send({ do: 'change', id: b.id, ...(p.includes('#') || /\/pull\//i.test(p) ? { watch: [...watch, p] } :
        { projects: [...b.projects, p.replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '')] }) }, () => { draft = ''; });
    });
    const watched = (p, change, remove, title = p, again = false) => {
      const action = again ? 'Watch again' : 'Stop watching';
      const label = h('span', '', title), x = press('b-x', again ? '+' : '', () => kit.send({ do: 'change', id: b.id, ...change }), { 'aria-label': `${action} ${p}`, title: action });
      if (!again) x.append(icon('bad', 13)); label.title = p;
      return h('div', 'b-proj', '', label, ...(remove ? [x] : []));
    };
    const skip = b.skip || [], own = new Map();
    for (const key of b.ownPulls || []) {
      const repo = key.split('#')[0];
      own.set(repo, (own.get(repo) || 0) + 1);
    }
    const projects = b.follows?.find(row => row.field === 'projects')?.keys || [];
    const chosen = b.chosenPulls || [];
    const rows = h('div', 'b-watches', '',
      ...projects.map(p => watched(p, { projects: b.projects.filter(q => q !== p) }, projects.length > 1 || chosen.length > 0)),
      ...chosen.map(p => watched(p, { watch: watch.filter(q => q !== p) }, true)),
      ...[...own].map(([p, n]) => watched(p, { skip: [...skip, p] }, true, `${p} · ${n} of yours`)),
      ...(skip.length ? [h('h3', '', 'Left out'), ...skip.map(p => watched(p, { skip: skip.filter(q => q !== p) }, true, p, true))] : []));
    const often = h('select'); often.setAttribute('aria-label', 'How often'); for (const [m, t] of [[5, 'every 5 min'], [10, 'every 10 min'], [30, 'every 30 min'], [60, 'every hour'], [360, 'every 6 hours'], [1440, 'once a day']]) often.append(new Option(t, m, false, m === b.minutes)); if (![...often.options].some(o => o.selected && +o.value === b.minutes)) often.prepend(new Option(`every ${b.minutes} min`, b.minutes, true, true)); often.addEventListener('change', () => kit.send({ do: 'change', id: b.id, minutes: +often.value }));
    const size = h('select'); size.setAttribute('aria-label', 'How long the answers are'); for (const [v, t] of [['short', 'short'], ['detailed', 'a bit more']]) size.append(new Option(t, v, false, v === (b.answers || 'short'))); size.addEventListener('change', () => kit.send({ do: 'change', id: b.id, answers: size.value }));
    const may = h('select'), place = h('select');
    const selected = b.may || (choosing?.id === b.id && choosing.may) || '';
    may.setAttribute('aria-label', 'May');
    place.setAttribute('aria-label', 'Works in');
    for (const [value, label] of [['', 'only read'], ['default', 'ask me each time'], ['acceptEdits', 'edit files, ask for the rest'], ['auto', 'work alone, nothing risky'], ['bypassPermissions', 'everything, unchecked']]) {
      may.append(new Option(label, value, false, value === selected));
    }
    const places = new Set(status.places || []);
    if (b.place) places.add(b.place);
    if (!b.place) place.append(new Option(places.size ? 'Choose a folder' : 'Open a local chat first', ''));
    for (const folder of places) place.append(new Option(folder, folder, false, folder === b.place));
    const works = h('div', 'b-often', '', h('span', '', 'Works in'), place);
    function choose() {
      choosing = may.value && !place.value ? { id: b.id, may: may.value } : null;
      works.style.display = may.value ? '' : 'none';
      if (!may.value || place.value) kit.send({ do: 'change', id: b.id, may: may.value, place: place.value });
    }
    works.style.display = selected ? '' : 'none';
    may.addEventListener('change', choose);
    place.addEventListener('change', choose);
    const wakes = h('select'); wakes.setAttribute('aria-label', 'Wakes');
    wakes.append(new Option('nobody', '', false, !b.wakes));
    const chats = status.chats || [];
    if (b.wakes && !chats.some(chat => chat.id === b.wakes)) wakes.append(new Option('Selected chat', b.wakes, false, true));
    for (const chat of chats) wakes.append(new Option(chat.title, chat.id, false, chat.id === b.wakes));
    wakes.addEventListener('change', () => kit.send({ do: 'change', id: b.id, wakes: wakes.value }));
    const home = h('section', 'b-home', '', face(kit, b, 206, 'page', true), h('h2', '', b.name), h('p', 'b-now' + (b.trouble ? ' b-bad' : ''), saying(b)), h('div', 'b-acts', '', lookNow(kit, b, 'b-btn b-go'), toggle(kit, b)),
      h('div', 'b-set', '', h('h3', '', 'Watches'), rows, add, h('p', 'b-oops', kit.error || ''), h('div', 'b-often', '', h('span', '', 'Looks'), often), h('div', 'b-often', '', h('span', '', 'Answers'), size), h('div', 'b-often', '', h('span', '', 'May'), may), works, h('div', 'b-often', '', h('span', '', 'Wakes'), wakes)),
      sure === b.id ? h('div', 'b-sure', '', h('span', '', `Remove ${b.name} and its finds?`), press('b-btn', 'Keep', () => { sure = ''; kit.redraw(); }), press('b-btn', 'Remove', () => { sure = ''; kit.send({ do: 'remove', id: b.id }); }, { 'data-control': 'remove ' + b.id })) : press('b-del', 'Remove this bot', () => { sure = b.id; kit.redraw(); }));
    const who = h('div', 'b-who', '', ...bots.map(x => { const t = press('b-tab' + (x.on ? '' : ' b-off'), '', () => { open = x.id; sure = ''; kit.redraw(); }, { 'aria-pressed': String(x === b), 'data-control': 'bot ' + x.id }); t.append(face(kit, x, 40, 'tab', false), x.name); if (x.news && x !== b) t.append(h('span', 'b-count', String(x.news))); return t; }),
      (() => { const t = press('b-tab b-new', '', () => { making = true; wrong = ''; kit.redraw(); }, { 'data-control': 'new' }); t.append(icon('plus'), 'New bot'); return t; })());
    const lines = b.result && !b.thread?.length ? [answer(kit, b)] : []; let when = '';
    for (const f of b.found) { const [sign, tone, words] = KINDS[f.kind] || ['issue', '', f.kind]; if (day(f.time) !== when) lines.push(h('p', 'b-day', when = day(f.time))); lines.push(h('div', 'b-line', '', h('div', 'b-dot ' + tone, '', icon(sign)), h('div', '', '', h('b', '', `${words} in ${f.repo}`), h('p', '', f.title), ...(f.reason ? [h('p', '', f.reason)] : []), h('div', 'b-do', '', press('b-btn', 'Open', () => kit.send({ do: 'open', id: b.id, url: f.url }), { title: 'Opens GitHub in your browser' }), press('b-btn', 'Ask Claude', () => kit.send({ do: 'ask', id: b.id, url: f.url }), { title: 'Puts it into the message box of your chat. Nothing is sent yet.' }))), h('time', '', (f.timeSource === 'look' ? 'Seen ' : '') + clock(f.time)))); }
    if (!b.found.length && !lines.length && !b.thread?.length) lines.push(h('div', 'b-line', '', h('div', 'b-dot b-quiet', '', icon('ok')), h('div', '', '', h('b', '', 'Nothing yet'), h('p', '', `${b.name} remembers what is there now, and tells you when something new comes.`))));
    else if (b.quiet) lines.push(h('div', 'b-line', '', h('div', 'b-dot b-quiet', '', icon('ok')), h('div', '', '', h('b', '', `${b.quiet} quiet ${b.quiet === 1 ? 'look' : 'looks'} today`), h('p', '', 'Nothing new. No tokens used.'))));
    const hint = h('p', 'b-hint', 'You can also ask in any chat, with any model: '); hint.append(h('q', '', `What did ${b.name} find?`), ' or ', h('q', '', `Turn ${b.name} off`));
    const it = h('div', 'b-page', '', home, h('section', '', '', who, ...(b.compacted ? [h('p', 'b-hint', `${b.compacted} older PR queue entries were combined to keep the list at 100.`)] : []), ...(b.pendingJobs ? [press('b-btn', `Dismiss ${b.pendingJobs} queued items`, () => kit.send({ do: 'dismiss', id: b.id, ids: b.pending }))] : []), ...(b.damaged ? [press('b-btn', 'Start this bot over', () => kit.send({ do: 'restart', id: b.id }), { title: 'Keeps the damaged file. Paid jobs start again tomorrow.' })] : []), ...lines, ...(b.thread || []).map((turn, i) => answer(kit, b, turn, i)), write(kit, b), hint)); run(kit); return it;
  }

  // The one that matters most now: with news, else the first that is on.
  const first = status => status.bots.find(x => x.news) || status.bots.find(x => x.on) || status.bots[0];
  const mini = (kit, b, at) => { const it = face(kit, b, 30, at, b.news > 0 || b.state === 'looking'); run(kit); return it; };
  // The card under the face in a chat's title bar.
  function card(kit, status) {
    const b = first(status);
    if (!b) { const c = h('div', 'b-card', '', h('div', 'b-top', '', h('div', '', '', h('b', '', 'No bot yet'), h('p', 'b-now', 'Scout can watch your GitHub projects.'))), h('div', 'b-feet', '', press('b-btn b-go', 'Set up Scout', () => kit.send({ do: 'show' })))); return c; }
    const it = h('div', 'b-card', '', h('div', 'b-top', '', face(kit, b, 76, 'card', true), h('div', '', '', h('b', '', b.name), h('p', 'b-now' + (b.trouble ? ' b-bad' : ''), saying(b))), toggle(kit, b)),
      h('div', 'b-few', '', ...(b.found.length ? b.found.slice(0, 3).map(f => { const [sign, , words] = KINDS[f.kind] || ['issue', '', f.kind], r = press('', '', () => kit.send({ do: 'open', id: b.id, url: f.url }), { title: `${words} in ${f.repo}: ${f.title}` }); r.append(icon(sign, 15), h('span', '', f.title), h('time', '', (f.timeSource === 'look' ? 'Seen ' : '') + clock(f.time))); return r; }) : [h('div', 'b-none', 'Nothing new yet.')])),
      h('div', 'b-feet', '', lookNow(kit, b, 'b-btn b-go'), press('b-btn', status.bots.length > 1 ? 'All bots' : 'Show all', () => kit.send({ do: 'show' }))));
    run(kit); return it;
  }
  return { CSS, briefed, parts, page, card, mini, first, saying, shown: () => open };
})();
