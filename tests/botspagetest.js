// The real Bots plugin and the real panel in a page with a real mouse. Only GitHub and Electron are pretended.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { EventEmitter } = require('events');
const edge = require('./edge');
const { plugin: makePlugin } = require('../plugins/Bots');

const P = path.resolve(__dirname, '../plugins/PluginsV2') + path.sep;
const files = JSON.parse(/\[('mark\.js'.*?)\]/.exec(fs.readFileSync(P + 'index.js', 'utf8'))[0].replace(/'/g, '"'));
const ui = '(function(){' + files.map(f => fs.readFileSync(P + f, 'utf8')).join('\n') + '\n})();';
const html = `<!doctype html><html data-mode=dark><meta charset=utf8><style>:root{--cds-surface-1:#151515;--cds-surface-2:#1f1f1f;--cds-text-primary:#efefef;--cds-text-secondary:#c2c2c2;--cds-border-line:#ffffff1f;--cds-fill-ghost-hover:#ffffff14;--cds-fill-accent:#9b74ec;--cds-clay:#9b74ec}
  body{margin:0;background:#151515;color:#eee;font:14px "Segoe UI"} .epitaxy-titlebar-end{display:flex;justify-content:flex-end;gap:6px;padding:8px} button{color:inherit}</style><body>
  <div class=epitaxy-titlebar-end><button data-cds-icon-only style="width:34px;height:34px;border:0;background:#ffffff14;border-radius:8px"><span data-cds=Icon>x</span></button></div>
  <div class=ProseMirror contenteditable=true style="margin:300px 40px 0;min-height:40px;border:1px solid #555"></div>
  <script>window.errors=[];onerror=m=>{errors.push(m)};onunhandledrejection=e=>errors.push(String(e.reason));
  const bar=document.querySelector('.epitaxy-titlebar-end'),top_={return:null,stateNode:{}},f={return:top_,child:null,memoizedProps:{sessionRef:{id:'chat1'}}};top_.child=f;top_.stateNode.current=top_;bar.__reactFiber$t=f;
  ${ui.replace(/<\/script/g, '<\\/script')}
  __ClaudePluginsV2.render({plugins:[],themes:[],fonts:[],versions:{}});</script>`;

class Port { postMessage() {} close() {} }

(async () => {
  if (process.argv[2]) process.env.BOTS_SHOTS = process.argv[2];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bots-page-')), opened = [], notices = [], logs = [];
  let issues = [], mode = '';
  const exec = (_p, args, _o, cb) => {
    const e = args.at(-1);
    const answer = e === 'user' ? { login: 'me' } : e.startsWith('user/repos') ? [{ full_name: 'me/garden' }, { full_name: 'me/pond' }, { full_name: 'me/old', archived: true }]
      : e.startsWith('search/issues') ? { items: [] } : /\/pulls\/\d+$/.test(e) ? { state: 'open', user: { login: 'me' }, head: { sha: 'a'.repeat(40) } }
      : e.includes('/pulls') || e.includes('/comments') ? []
      : e.startsWith('repos/me/garden/issues') ? issues : e.includes('/issues') ? [] : e.includes('/actions/runs') ? { workflow_runs: [] } : { default_branch: 'main', name: e.split('/').pop() };
    setTimeout(() => mode === 'login' ? cb(Error('x'), '', 'run gh auth login') : cb(null, JSON.stringify(answer), ''), 20);
    return { kill() {} };
  };
  const plugin = makePlugin(exec);
  const page = await edge(html, { width: 1000, height: 860, offline: true, shots: process.env.BOTS_SHOTS }), { ev, nap, click } = page;
  const wc = Object.assign(new EventEmitter(), { isDestroyed: () => false, getURL: () => 'https://claude.ai/', isFocused: () => true, executeJavaScript: code => ev(code) });
  const app = new EventEmitter();
  const text = q => ev(`document.querySelector(${JSON.stringify(q)})?.innerText.replace(/\\s+/g,' ').trim()`);
  const until = async (what, fn) => { for (const end = Date.now() + 8000; Date.now() < end; await nap(50)) { const v = await fn(); if (v) return v; } throw new Error(`never: ${what}\npage: ${await text('body')}\nerrors: ${await ev('errors.join()')}\nlogs: ${logs.join()}`); };
  const tryPress = async t => { await ev(`(()=>{document.querySelectorAll('[data-t]').forEach(e=>e.removeAttribute('data-t'));const b=[...document.querySelectorAll('#venclave button,#ven-bots button')].find(b=>b.innerText.trim()===${JSON.stringify(t)}||b.getAttribute('aria-label')===${JSON.stringify(t)});if(!b)throw new Error('no button '+${JSON.stringify(t)});b.setAttribute('data-t','')})()`); await click('[data-t]'); };
  const press = async t => { for (let i = 0; ; i++) try { return await tryPress(t); } catch (e) { if (i > 3 || !/not there/.test(e.message)) throw e; } };   // it was drawn again in between
  const shot = async name => { if (process.env.BOTS_SHOTS) { await nap(700); await page.shot(name); } };
  const ask = async input => { const { port, token } = JSON.parse(fs.readFileSync(path.join(root, 'data/Bots/bridge.json'), 'utf8')); return (await fetch(`http://127.0.0.1:${port}/bots?input=${encodeURIComponent(JSON.stringify(input))}`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })).text(); };
  const bot = () => plugin.commands.list()[0];
  try {
    await plugin.start({ userDir: root, log: m => logs.push(m), modules: { chat: { exports: { claudeCodeSessionManager: { sessions: new Map([['desk', { title: 'Review desk', cwd: __dirname, backend: { kind: 'local' } }]]) } } } }, electron: { app, MessageChannelMain: class { port1 = new Port(); port2 = new Port(); }, webContents: { getAllWebContents: () => [wc] }, shell: { openExternal: async u => opened.push(u) } },
      venclave: { setting: async () => false, notice: async n => notices.push(n) } });
    await until('the page script', () => ev('!!window.__VenclaveBots'));
    assert.equal(await ev(`!!document.querySelector('[data-ven-bots]')`), false, 'no face without a bot');

    assert.match(await ask({ do: 'show' }), /page is open/);
    await until('the own projects', async () => /garden/.test(await text('.b-first')));
    assert.doesNotMatch(await text('.b-first'), /old/);
    await shot('1-first');
    await press('garden'); await press('Start watching');
    await until('the bot', async () => /Scout/.test(await text('.b-home h2') || ''));
    assert.deepEqual(bot().projects, ['me/garden']);
    await until('the first look', () => bot().last);
    await until('look finished on page', async () => /garden · next look/i.test(await text('.b-now')));
    for (const label of ['May', 'Works in']) {
      await click(`select[aria-label="${label}"]`);
      await page.key('ArrowDown', 40); await page.key('Enter', 13);
    }
    await until('acting bot', () => bot().may === 'default' && bot().place === __dirname);
    await click('select[aria-label="May"]');
    await page.key('ArrowUp', 38); await page.key('Enter', 13);
    await until('only read', () => !bot().may);
    await click('select[aria-label="Wakes"]');
    await page.key('ArrowDown', 40); await page.key('Enter', 13);
    await until('the waking chat', () => bot().wakes === 'desk');
    await ev(`__VenclaveBots.take(${JSON.stringify({ bots: [bot()], chats: [{ id: 'desk', title: 'A chat with a very long title '.repeat(5) }], mine: [], sounds: false })})`); await ev(`document.querySelector('select[aria-label="Wakes"]').scrollIntoView({ block: 'center' })`);
    assert(await ev(`(() => { const s = document.querySelector('select[aria-label="Wakes"]').getBoundingClientRect(), c = document.querySelector('.b-home').getBoundingClientRect(); return s.left > c.left + 60 && s.right < c.right; })()`), 'a long title stays inside'); await shot('8-wakes');

    issues = [{ number: 7, title: 'The gate squeaks', html_url: 'https://github.com/me/garden/issues/7', created_at: new Date(Date.now() + 1000).toISOString(), updated_at: new Date().toISOString() }];
    await press('Look now');
    await until('the find', async () => /gate squeaks/.test(await text('.b-page')));
    await shot('2-find');
    await press('Open'); await until('GitHub', () => opened.length); assert.deepEqual(opened, ['https://github.com/me/garden/issues/7']);

    // An AI in a chat changes the same bot, and the open page follows.
    assert.match(await ask({ do: 'off', bot: 'scout' }), /: off/);
    await until('off on the page', async () => /^Off/.test(await text('.b-switch')));
    await click('.b-switch'); await until('on again', () => bot().on);

    // Typing survives what comes in meanwhile.
    await click('.b-add input'); await page.send('Input.insertText', { text: 'me/po' });
    await ask({ do: 'change', bot: 'scout', minutes: 60 }); await nap(500);
    await page.send('Input.insertText', { text: 'nd' }); await press('Add');
    await until('the second project', () => bot().projects.length === 2); assert.deepEqual(bot().projects, ['me/garden', 'me/pond']);

    for (const ref of ['https://github.com/Me/Pond/pull/9', 'me/garden#10']) {
      await click('.b-add input'); await page.send('Input.insertText', { text: ref }); await press('Add');
      const key = ref.includes('/pull/') ? 'me/pond#9' : 'me/garden#10';
      await until('the watched pull request', () => bot().watch?.includes(key));
      await press(`Stop watching ${key}`); await until('the PR was removed', () => !bot().watch?.includes(key));
    }

    await press('Ask Claude'); await until('the message box', async () => /gate squeaks/.test(await text('.ProseMirror')));
    assert.equal(await ev(`!!document.querySelector('#venclave')`), false, 'the panel is out of the way');

    await until('the face', () => ev(`!!document.querySelector('[data-ven-bots]')`));
    issues.push({ ...issues[0], number: 8, title: 'A second one' }); await plugin.commands.look('scout'); await until('news', () => ev(`!!document.querySelector('[data-ven-bots][data-news]')`));
    await click('[data-ven-bots]'); await page.key('Escape', 27); await nap(3500); assert(bot().news > 0, 'a card that was closed at once was not read');
    await click('[data-ven-bots]'); assert.match(await text('#ven-bots'), /Scout.*gate squeaks/); await until('read', () => !bot().news); await shot('3-card');
    await page.key('Escape', 27); await until('closed', async () => !await ev(`!!document.querySelector('#ven-bots')`));
    await click('[data-ven-bots]'); await press('Show all'); await until('the page', async () => /Scout/.test(await text('.b-home h2') || ''));

    // An answer as an AI writes it: text to read, inside its column, and never markup of its own.
    const reply = '**What it does:** opens the `gate.js` file.\n\n- one\n- two <img src=x onerror=errors.push(1)>\n\n' + 'A long line about the pond and the gate. '.repeat(24);
    await ev(`__VenclaveBots.take(${JSON.stringify({ bots: [{ ...bot(), news: 0, result: reply }], mine: [], sounds: false })})`);
    await until('the answer', async () => /What it does: opens the gate.js file/.test(await text('.b-said') || '')); await shot('5-answer');
    assert.deepEqual(await ev(`[document.querySelectorAll('.b-said li').length, document.querySelectorAll('.b-said img').length, !!document.querySelector('.b-page pre'), [...document.querySelectorAll('.b-page *')].filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' && getComputedStyle(e).textOverflow !== 'ellipsis').map(e => e.className).join()]`), [2, 0, false, '']);
    const high = () => ev(`document.querySelector('.b-said').clientHeight`), less = await high(); await press('Show all'); await until('all of it', async () => await high() > less); await shot('6-all'); await press('Show less');
    // Without a graphics card, or when it stops halfway, a bot is still drawn: never a letter, never nothing.
    {
      let painted = 0, lost; const brush = () => new Proxy({}, { get: (o, k) => k in o ? o[k] : /^create/.test(k) ? () => ({ addColorStop() {} }) : () => { if (k === 'fill') painted++; }, set: (o, k, v) => (o[k] = v, true) });
      const load = gl => new Function('document', 'Path2D', ['flat.js', 'spirits.js'].map(f => fs.readFileSync(path.join(__dirname, '../plugins/Bots/page', f), 'utf8')).join('\n') + '; return { spiritOn, POSES };')({ createElement: () => ({ getContext: () => gl(), addEventListener: (_, f) => { lost = f; } }) }, class { moveTo() {} bezierCurveTo() {} });
      const face = { width: 100, height: 100, getContext: brush }, colours = { col: [.9, .5, .7], deep: [.4, .1, .2], leaf: [.3, .6, .4] };
      const none = load(() => null);
      for (const pose in none.POSES) { painted = 0; const r = none.spiritOn(face, colours, 0, none.POSES[pose]); r.settle(); assert.equal(r.draw(1), true, pose); assert.ok(painted > 8, pose + ' is drawn'); }
      let there = true; const card = new Proxy({}, { get: (_, k) => k === 'getExtension' ? () => null : k === 'getProgramParameter' ? () => true : /^[A-Z_]+$/.test(String(k)) ? 1 : () => ({}) });
      const some = load(() => there ? card : null), r = some.spiritOn(face, colours, 0, {});
      painted = 0; assert.equal(r.draw(1), true); assert.equal(painted, 0, 'the graphics card draws him'); there = false; lost(); assert.equal(r.draw(1.1), true); assert.ok(painted > 8, 'the brush takes over');
      const clock = performance.now; try { there = true; performance.now = () => clock.call(performance) + 31000; painted = 0; assert.equal(r.draw(1.2), true); assert.equal(painted, 0, 'and the card again once it is back'); } finally { performance.now = clock; }
    }
    const { briefed, parts } = new Function(fs.readFileSync(path.join(__dirname, '../plugins/Bots/page/view.js'), 'utf8') + '; return VenclaveBots;')(), started = Date.now();
    assert.deepEqual(['## **Work brief**\nFix it', 'a\n  Work brief: x', 'no work brief here', undefined].map(briefed), [true, true, false, false]);
    assert.deepEqual(['Two PRs wait.\n\n## Details\nPR 46', '## Details\nOnly this', 'All the details are fine', 'A\n**Details**', 'A\n## Details: urgent', 'A\n## **Details:**\nB'].map(parts),
      [{ first: 'Two PRs wait.', more: 'PR 46' }, { first: 'Only this', more: '' }, { first: 'All the details are fine', more: '' }, { first: 'A\n**Details**', more: '' }, { first: 'A\n## Details: urgent', more: '' }, { first: 'A', more: 'B' }]);
    parts('\n'.repeat(50000)); briefed('\n'.repeat(50000)); assert(Date.now() - started < 200, 'empty lines don\'t stall the page');

    // The person sees the short part, and the rest on a press. How long it is can be chosen for each bot.
    await ev(`__VenclaveBots.take(${JSON.stringify({ bots: [{ ...bot(), result: 'Two pull requests wait for your yes. Nothing is broken.\n\n## Details\nPR 46: `renew.js:21`, proof in **updatestest**.' }], mine: [], sounds: false })})`);
    await until('the short part', async () => await text('.b-said') === 'Two pull requests wait for your yes. Nothing is broken.'); await shot('7-short');
    await press('Details'); await until('the rest', async () => /PR 46: renew\.js:21/.test(await text('.b-said'))); await press('Hide details'); await until('gone again', async () => !/PR 46/.test(await text('.b-said')));
    assert.equal(bot().answers, undefined); await ev(`(() => { const s = document.querySelector('select[aria-label="How long the answers are"]'); s.value = 'detailed'; s.dispatchEvent(new Event('change')); })()`); await until('the choice', () => bot().answers === 'detailed');
    assert.match(await ask({ do: 'change', bot: 'scout', answers: 'novel' }), /could not/); assert.equal(bot().answers, 'detailed');

    await nap(400);   // let the last settings revision reach the page before the fixture
    // Only what needs the person has the "!".
    const row = (kind, title, reason) => ({ kind, title, reason, repo: 'me/garden', url: 'https://github.com/me/garden/pull/3', time: Date.now() });
    await ev(`__VenclaveBots.take(${JSON.stringify({ bots: [{ ...bot(), trouble: '', thread: [], found: [row('PR needs attention', '#3 New gate (by ann)', 'Reviewer requested changes'), row('Skipped', '#3 rabbit[bot]: Confirmed as addressed', 'comment edited: Status of a bot'), row('Skipped', '#3 me: Done, thanks', 'Your own action'), row('PR activity', '#4 Paint (by bo)', 'PR merged')] }], mine: [], sounds: false })})`);
    await until('the rows', async () => /Confirmed as addressed/.test(await text('.b-page')));
    assert.deepEqual(JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.b-line')].filter(x => /me\\/garden/.test(x.innerText)).map(x => [x.querySelector('.b-dot').classList.contains('b-quiet'), x.querySelector('.b-dot path').getAttribute('d').startsWith('M12 8v4m0 4')]))`)), [[false, true], [true, false], [true, false], [true, false]]);
    await shot('9-skipped');
    await ev(`__VenclaveBots.take(${JSON.stringify({ bots: [{ ...bot(), trouble: '', found: [], thread: [
      { job: 'Check the garden project for new issues.', why: 'You', result: 'The gate squeaks. I found one report from today.' },
      { job: 'What should I check first?', why: 'You', result: 'Start with the **top hinge**. The gate still closes.\n\n## Details\nCheck the screws.', input: 42, output: 15, model: 'model' },
    ] }], mine: [], sounds: false })})`);
    await until('thread', async () => /Check the garden.*top hinge/.test(await text('.b-page')));
    await click('.b-write textarea'); await shot('thread-dark');
    await ev(`document.documentElement.dataset.mode='light';document.documentElement.style.cssText='--cds-surface-1:#fff;--cds-surface-2:#faf9f7;--cds-text-primary:#222;--cds-text-secondary:#555;--cds-border-line:#0002;--cds-fill-ghost-hover:#0001';document.body.style.background='#eee'`);
    await shot('thread-light');
    await press('Details'); await until('turn details', async () => /Check the screws.*42 tokens in, 15 out/.test(await text('.b-page')));
    const refs = ['me/garden#9', 'me/pond#10'];
    await ask({ do: 'change', bot: 'scout', watch: refs });
    await until('mixed watches', async () => /2 projects, 2 pull requests/.test(await text('.b-now')));
    await shot('mixed-page');
    await ev('__ClaudePluginsV2.close()');
    await click('[data-ven-bots]');
    assert.match(await text('#ven-bots .b-now'), /2 projects, 2 pull requests/);
    await shot('mixed-card');
    await press('Show all');
    await until('watches page', () => text('.b-watches'));
    const set = b => ev(`__VenclaveBots.take(${JSON.stringify({ bots: [b], mine: [], sounds: false })})`);
    await set({ ...bot(), about: '1 pond', canLook: true, state: 'waiting', projects: [], watch: [] });
    assert.match(await text('.b-now'), /1 pond/);
    assert.equal(await ev(`document.querySelector('.b-acts button').disabled`), false);
    await ask({ do: 'change', bot: 'scout', mine: true });
    await until('mine saved', () => bot().mine);
    await nap(400);
    await set({ ...bot(), about: '2 pull requests', waitingItems: 5, canLook: true, ownPulls: refs, trouble: '', state: 'waiting' });
    assert.match(await text('.b-now'), /2 pull requests · 5 items wait until the chat is free/);
    assert.equal(await ev(`!!document.querySelector('.b-now.b-bad')`), false);
    await shot('own-prs-waiting');
    await ev(`document.querySelector('.b-watches [aria-label="Stop watching me/garden"]').click()`);
    await until('own repository left out', () => bot().skip?.includes('me/garden'));
    await until('left out on the page', async () => /Left out/.test(await text('.b-watches')));
    await press('Watch again me/garden');
    await until('repository watched again', () => !bot().skip?.length);
    await ask({ do: 'change', bot: 'scout', mine: false, watch: [] });
    await until('restored project watches', async () => /2 projects/.test(await text('.b-now')) && !/pull requests/.test(await text('.b-now')));
    await until('restored look finished', () => bot().state !== 'looking');
    await nap(400);

    mode = 'login'; await press('Look now'); await until('trouble', async () => /sign in/.test(await text('.b-now'))); await shot('4-trouble'); mode = '';
    await press('Remove this bot'); await press('Remove'); await until('no bot', () => !plugin.commands.list().length);

    assert.equal(await ev('errors.join()'), ''); assert.deepEqual(logs, []);
    plugin.stop(); await until('all gone', async () => !await ev(`!!(window.__VenclaveBots||document.querySelector('[data-ven-bots],#ven-bots')||[...document.querySelectorAll('.v-views button')].some(b=>b.innerText==='Bots'))`));
    console.log('Bots page ok');
  } finally { plugin.stop(); await page.close?.(); fs.rmSync(root, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 500));
