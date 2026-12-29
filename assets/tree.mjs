// Draws assets/tree.svg from GitHub's numbers: stars are blossoms, forks are twigs, watchers are fireflies, contributors
// and sponsors are lanterns. It draws up to 260 blossoms, 14 extra twigs, 40 fireflies and 7 lanterns; the numbers below are always right. node assets/tree.mjs [stars forks watchers], to see how other numbers look
import { writeFileSync } from 'node:fs';

const headers = { accept: 'application/vnd.github+json', ...(process.env.GITHUB_TOKEN && { authorization: `Bearer ${process.env.GITHUB_TOKEN}` }) };
const get = async (url, options) => { const r = await fetch(url, { headers, ...options }); if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${url}`); return r; };
const json = async (...all) => (await get(...all)).json();
const REPO = 'https://api.github.com/repos/6xvl/Venclave';

const repo = await json(REPO), given = process.argv.slice(2).map(Number);
const [stars = repo.stargazers_count, forks = repo.forks_count, watchers = repo.subscribers_count] = given;
// Whatever is wrong with an answer, the picture there is stays.
if (![stars, forks, watchers].every(n => Number.isInteger(n) && n >= 0)) throw new Error('GitHub gave no numbers');
const people = (await json(`${REPO}/contributors?per_page=30`)).filter(p => p.type === 'User').slice(0, 6).map(p => ({ login: p.login, picture: p.avatar_url }));
// Only with a token, and only the sponsors who show themselves.
let sponsors = [];
if (process.env.GITHUB_TOKEN) {
  const query = 'query{user(login:"6xvl"){sponsorshipsAsMaintainer(first:4,includePrivate:false){nodes{sponsorEntity{...on User{login avatarUrl}...on Organization{login avatarUrl}}}}}}';
  const answer = await json('https://api.github.com/graphql', { method: 'POST', body: JSON.stringify({ query }) });
  if (answer.errors || !answer.data?.user) throw new Error('GitHub gave no sponsors: ' + (answer.errors?.[0]?.message || 'no answer'));
  sponsors = answer.data.user.sponsorshipsAsMaintainer.nodes.map(n => n.sponsorEntity).filter(Boolean).map(p => ({ login: p.login, picture: p.avatarUrl, gold: true }));
}
const picture = async url => { const r = await get(url + (url.includes('?') ? '&' : '?') + 's=80', { headers: {} }); const type = /^image\/(png|jpeg|webp|gif)/.exec(r.headers.get('content-type') || '')?.[0]; if (!type) throw new Error('A picture of a person is no picture'); return `data:${type};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`; };
const lit = await Promise.all([...sponsors, ...people].slice(0, 7).map(async p => ({ ...p, picture: await picture(p.picture) })));

const W = 920, H = 460;
let seed = 7;
const chance = () => (seed = seed * 16807 % 2147483647) / 2147483647, round = n => Math.round(n * 10) / 10;
const safe = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const LIMB = [[930, 96], [700, 62], [420, 160], [96, 116]];
const at = ([a, b, c, d], t) => [0, 1].map(i => (1 - t) ** 3 * a[i] + 3 * (1 - t) ** 2 * t * b[i] + 3 * (1 - t) * t * t * c[i] + t ** 3 * d[i]);
// Four twigs of its own, and one more for each of the first 14 forks.
const twigs = Array.from({ length: 4 + Math.min(forks, 14) }, (_, i) => {
  const [x, y] = at(LIMB, .1 + (i * .381966 + .12) % .8), side = i % 3 === 1 ? -1 : 1, long = 52 + chance() * 46, lean = -26 - chance() * 34;
  return [[x, y], [x + lean * .2, y + side * long * .4], [x + lean * .6, y + side * long * .8], [x + lean, y + side * long * (side < 0 ? .72 : 1)]];
});
const lines = [LIMB, ...twigs], line = ([a, b, c, d]) => `M${a.map(round)}C${b.map(round)} ${c.map(round)} ${d.map(round)}`;
const blossom = i => {
  const [x, y] = at(lines[i % lines.length], 1 - (Math.floor(i / lines.length) * .381966) % .92), wide = i < lines.length ? 0 : 15;
  return `<g transform="translate(${round(x + (chance() - .5) * wide)} ${round(y + (chance() - .5) * wide)}) rotate(${round(chance() * 72)}) scale(${round((stars < 40 ? 1.2 : .95) * (.85 + chance() * .3) * 100) / 100})"><use href="#b" class="b" style="animation-delay:-${round(chance() * 5)}s"/></g>`;
};
const firefly = i => `<circle class="w" cx="${round(70 + (i * 211.7) % 790)}" cy="${round(180 + (i * 97.3) % 150)}" r="2.6" style="animation-delay:-${round(chance() * 6)}s"/>`;
const lantern = (p, i) => {
  const t = .22 + i * .11, [x, y] = at(LIMB, 1 - t), rope = 92 + (i % 2) * 34, glow = p.gold ? '#ffcf5c' : '#c9a8ff';
  return `<g class="l" style="transform-origin:${round(x)}px ${round(y)}px;animation-delay:-${round(i * 1.3)}s"><title>${safe(p.login)}</title><path d="M${round(x)} ${round(y)}v${rope}" stroke="#8a6a78" stroke-width="1.6"/><circle cx="${round(x)}" cy="${round(y + rope + 27)}" r="44" fill="${glow}" opacity=".2"/><image href="${p.picture}" x="${round(x - 25)}" y="${round(y + rope + 2)}" width="50" height="50" clip-path="url(#c${i})"/><clipPath id="c${i}"><circle cx="${round(x)}" cy="${round(y + rope + 27)}" r="25"/></clipPath><circle cx="${round(x)}" cy="${round(y + rope + 27)}" r="26.500" fill="none" stroke="${glow}" stroke-width="3"/></g>`;
};
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
const legend = [[stars, 'star', 'stars', 'blossoms'], [forks, 'fork', 'forks', 'twigs'], [watchers, 'watcher', 'watchers', 'fireflies'], [lit.length - sponsors.length, 'maker', 'makers', 'lanterns'], ...(sponsors.length ? [[sponsors.length, 'sponsor', 'sponsors', 'gold lanterns']] : [])];
writeFileSync(new URL('tree.svg', import.meta.url), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Our tree on GitHub: ${legend.map(([n, one, more]) => many(n, one, more)).join(', ')}">
<defs><linearGradient id="f" x1="0" y1="0" x2="0" y2="-20" gradientUnits="userSpaceOnUse"><stop stop-color="#7a4fd6"/><stop offset="1" stop-color="#d3bcff"/></linearGradient><linearGradient id="k" x1="1" y1="0" x2="0" y2="0"><stop stop-color="#4c2832"/><stop offset="1" stop-color="#8d5560"/></linearGradient><linearGradient id="t" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#a77bff"/><stop offset="1" stop-color="#7a4fe0"/></linearGradient>
<path id="p" d="M0 0C-9 -5 -10 -17 -3 -20L0 -17L3 -20C10 -17 9 -5 0 0Z" fill="url(#f)" stroke="#5c37b0" stroke-opacity=".35" stroke-width=".6"/><g id="b">${[0, 72, 144, 216, 288].map(r => `<use href="#p" transform="rotate(${r})"/>`).join('')}<circle r="3.4" fill="#ffe3a3"/></g></defs>
<style>text{font-family:"Segoe UI",-apple-system,sans-serif}.b{animation:s 5s ease-in-out infinite}.l{animation:h 6s ease-in-out infinite}.w{fill:#ffc94d;animation:g 6s ease-in-out infinite}.d{opacity:0;animation:d 10s linear infinite}@keyframes s{50%{transform:rotate(7deg) scale(1.05)}}@keyframes h{0%,to{transform:rotate(-1.6deg)}50%{transform:rotate(1.6deg)}}@keyframes g{0%,to{opacity:.15;transform:none}50%{opacity:1;transform:translate(14px,-18px)}}@keyframes d{8%{opacity:.9}85%{opacity:.7}to{transform:translate(-190px,250px) rotate(320deg);opacity:0}}@media (prefers-reduced-motion:reduce){.b,.l,.w,.d{animation:none}.w{opacity:1}}</style>
<g fill="none" stroke="url(#k)" stroke-linecap="round"><path d="${line(LIMB)}" stroke-width="8"/>${twigs.map(t => `<path d="${line(t)}" stroke-width="3.4"/>`).join('')}</g>
${lit.map(lantern).join('\n')}
${Array.from({ length: Math.min(stars, 260) }, (_, i) => blossom(i)).join('\n')}
${Array.from({ length: Math.min(watchers, 40) }, (_, i) => firefly(i)).join('')}
${[[640, 90, 0], [780, 80, 3.3], [380, 110, 6.600]].map(([x, y, s]) => `<g transform="translate(${x} ${y})"><use href="#p" class="d" style="animation-delay:${s}s"/></g>`).join('')}
${legend.map(([n, one, more, what], i) => { const x = round(W / 2 + (i - (legend.length - 1) / 2) * 172); return `<text x="${x}" y="402" text-anchor="middle" font-size="38" font-weight="650" letter-spacing="-1" fill="url(#t)">${n}</text><text x="${x}" y="426" text-anchor="middle" font-size="16" font-weight="600" fill="#9a76ea">${n === 1 ? one : more}</text><text x="${x}" y="447" text-anchor="middle" font-size="13.500" fill="#8d84a3">${what}</text>`; }).join('\n')}
</svg>
`);
console.log(legend.map(([n, one, more]) => many(n, one, more)).join(', '));
