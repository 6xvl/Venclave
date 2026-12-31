// Runs in Claude's page: the face in each chat's title bar with its card, the Bots page for the panel, and the sounds.
if (window.__VenclaveBots) window.__VenclaveBots.leave();

let status = { bots: [], mine: [], sounds: true }, card = null, barOf = null, audio = null, count = 0, waiting = null, seen = 0;
const asked = [], answers = new Map(), minis = new Set(), pages = window.__VenclavePages ||= new Map(), host = () => window.__ClaudePluginsV2;
const vars = document.createElement('style');
vars.textContent = `#ven-bots{--v-text:var(--cds-text-primary,#ffffffed);--v-dim:var(--cds-text-secondary,#ffffff91);--v-line:var(--cds-border-line,#ffffff1f);--v-hover:var(--cds-fill-ghost-hover,#ffffff13);--v-accent:var(--cds-fill-accent,#257de0);
  position:fixed;z-index:9000;border-radius:18px;background:var(--cds-surface-2,#1f1f1f);color:var(--v-text);box-shadow:0 0 0 1px var(--v-line),0 18px 50px #0008;animation:ven-bots .22s cubic-bezier(.2,1.2,.4,1)}
  @keyframes ven-bots{from{opacity:0;transform:translateY(-6px) scale(.98)}} @media(prefers-reduced-motion:reduce){#ven-bots{animation:none}} :is(#venclave,#ven-bots){--b-ink:${inkOn('var(--v-accent)')}} [data-ven-bots]{position:relative}
  [data-ven-bots] canvas.b-face{width:30px;height:30px;margin:-4px 0 -2px} [data-ven-bots][data-news]::after{content:"";position:absolute;right:3px;top:3px;width:8px;height:8px;border-radius:50%;background:var(--cds-fill-accent,#257de0)}` + VenclaveBots.CSS;
document.head.append(vars);

const still = () => { try { return localStorage.getItem('venclave-still') === '1'; } catch { return false; } };
const kit = {
  error: '',
  moving: () => !still() && !matchMedia('(prefers-reduced-motion: reduce)').matches && !document.querySelector('[data-reduce-motion="true"]'),
  accent: () => getComputedStyle(document.documentElement).getPropertyValue('--cds-clay').trim() || '#d97757',
  redraw: draw,
  send(command, ok) {
    kit.error = '';
    if (command.do === 'show') { close(); host()?.open('bots'); return; }
    if (command.do === 'ask') return askClaude(command);
    const n = ++count; answers.set(n, ok);
    if (command.do === 'turn') sound(command.on ? 'wink' : 'sleep');
    tell({ n, ...command });
  },
};
function tell(command) { if (waiting) { waiting(command); waiting = null; } else asked.push(command); }

// It is put into the message box, and the person reads it before it goes anywhere.
function askClaude({ id, url, brief }) {
  const bot = status.bots.find(b => b.id === id);
  const f = bot?.found.find(x => x.url === url);
  const body = brief && VenclaveBots.briefed(bot?.result) ? bot.result : f ? `${f.kind} in ${f.repo}: "${f.title}" ${f.url} ` : '';
  if (!body) return;
  close(); host()?.close();
  const box = document.querySelector('.ProseMirror[contenteditable=true]'); if (!box) { kit.error = 'Open a chat first.'; draw(); return; }
  box.focus(); document.execCommand('insertText', false, body);
}

function sound(name) {
  if (!status.sounds) return;
  try {
    audio ||= new AudioContext({ sampleRate: RATE });
    const s = soundOf(name), b = audio.createBuffer(2, s[0].length, RATE), from = audio.createBufferSource();
    s.forEach((c, i) => b.copyToChannel(c, i)); from.buffer = b; from.connect(audio.destination); from.start();
  } catch (e) { console.warn('Venclave: no sound.', e); }
}

// What is on the screen has been seen, once there was time to look.
const shown = () => card ? VenclaveBots.first(status) : document.querySelector('#venclave .b-home') ? status.bots.find(b => b.id === VenclaveBots.shown()) : null;
function look(b) {
  if (!b?.news || seen) return;
  seen = setTimeout(() => { seen = 0; const now = shown(); if (now?.id !== b.id) look(now); else if (document.hasFocus() && !document.hidden) kit.send({ do: 'seen', id: b.id }); }, 3000);
}
const busy = root => { const a = document.activeElement; return root?.contains(a) && /^(INPUT|SELECT)$/.test(a.tagName); };

const button = titleButton({
  name: 'bots',
  shows: () => status.bots.length > 0,
  press: () => { const b = document.activeElement?.closest?.('[data-ven-bots]') || document.querySelector('[data-ven-bots]:hover') || document.querySelector('[data-ven-bots]'); card ? close() : open(b); },
  picture: () => { const c = document.createElement('span'); c.className = 'b-mini'; minis.add(c); fillMini(c, minis.size); return c; },
  looks: () => { const b = VenclaveBots.first(status); return { label: b ? `${b.name}: ${b.news ? b.news + ' new. ' : ''}${VenclaveBots.saying(b)}` : 'Bots', news: status.bots.reduce((n, x) => n + x.news, 0) }; },
});
function fillMini(c, i) { const b = VenclaveBots.first(status); if (b) c.replaceChildren(VenclaveBots.mini(kit, b, 'bar' + (c.venAt ||= i))); }

function open(from) {
  if (!from) return;
  barOf = from; card = document.createElement('div'); card.id = 'ven-bots'; card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Bots'); document.body.append(card);
  drawCard(); const r = from.getBoundingClientRect(); card.style.top = r.bottom + 8 + 'px'; card.style.left = Math.max(8, Math.min(innerWidth - card.offsetWidth - 8, r.right - card.offsetWidth)) + 'px';
  card.querySelector('button')?.focus({ preventScroll: true });
}
function close() { if (!card) return; card.remove(); card = null; if (barOf?.isConnected) barOf.focus({ preventScroll: true }); }
function drawCard() { const k = document.activeElement?.dataset?.control; card.replaceChildren(VenclaveBots.card(kit, status)); if (k) card.querySelector(`[data-control="${CSS.escape(k)}"]`)?.focus(); look(VenclaveBots.first(status)); }
// A button that is replaced between press and release would lose its click.
let down = false, late = false;
const pressed = () => { down = true; }, released = () => { down = false; if (late) setTimeout(draw); };
function draw() {
  if (down) { late = true; return; }
  late = false;
  for (const c of minis) if (c.isConnected) fillMini(c); else minis.delete(c);
  button.look(); if (card) drawCard(); host()?.page('bots'); if (map) host()?.page('crewmap');
}
const away = e => { if (card && !card.contains(e.target) && !e.target.closest?.('[data-ven-bots]')) close(); };
const key = e => { if (card && e.key === 'Escape') { e.stopPropagation(); close(); } };
addEventListener('pointerdown', pressed, true); addEventListener('pointerup', released, true); addEventListener('pointercancel', released, true); addEventListener('pointerdown', away, true); addEventListener('keydown', key, true);
const minute = setInterval(() => { if (!document.hidden && !busy(card) && !busy(document.getElementById('venclave'))) draw(); }, 30000);

let map = null;
pages.set('bots', { title: 'Bots', draw: () => { const it = VenclaveBots.page(kit, status); look(status.bots.find(b => b.id === VenclaveBots.shown())); return it; }, opened: () => { tell({ do: status.mine.length ? 'chats' : 'mine' }); } });
// The map is there only while Crews are on: what comes with the bots lists the crews only then.
function crewMap(now) {
  if (now.crews && !map) map = VenclaveMap.join(kit, pages, VenclaveBots.coloursOf);
  else if (now.bots && !now.crews && map) { map.leave(); map = null; } else return;
  host()?.page('crewmap');
}
host()?.page('bots');

window.__VenclaveBots = {
  next: () => asked.length ? Promise.resolve(asked.shift()) : new Promise(r => { waiting = r; }),
  take(now, answer) {
    status = { ...status, ...now };   // a crew comes alone: the bots stay as they are
    crewMap(now); map?.take(now);
    if (answer) { const ok = answers.get(answer.n); answers.delete(answer.n); kit.error = answer.error || ''; if (!answer.error) ok?.(answer.id); }
    draw();
  },
  sound,
  leave() { waiting?.(null); close(); button.leave(); clearInterval(minute); clearTimeout(seen); removeEventListener('pointerdown', pressed, true); removeEventListener('pointerup', released, true); removeEventListener('pointercancel', released, true); removeEventListener('pointerdown', away, true); removeEventListener('keydown', key, true); pages.delete('bots'); map?.leave(); host()?.page('bots'); vars.remove(); audio?.close(); delete window.__VenclaveBots; },
};
