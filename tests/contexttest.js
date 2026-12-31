// The ContextView plugin: its sums, and its rows in a popup built like Claude's.   node contexttest.js [folder for pictures]
const path = require('path'), assert = require('assert');
const edge = require('./edge');
const DIR = path.join(__dirname, '../plugins/ContextView'), { rowsOf, short } = require(DIR + '/count');

// A real count, of a chat with 337160 tokens.
const cat = (id, tokens, isDeferred) => ({ id, tokens, isDeferred });
const real = () => ({
  totalTokens: 337160, rawMaxTokens: 500000, autoCompactThreshold: 467000, isAutoCompactEnabled: true, lastCompactedAt: 'x',
  categories: [cat('system_prompt', 2519), cat('system_tools', 24346), cat('mcp_tools', 1849), cat('mcp_instructions', 6712), cat('mcp_tools_deferred', 539746, true), cat('system_tools_deferred', 17694, true), cat('custom_agents', 889), cat('memory_files', 3413), cat('skills', 9938), cat('messages', 287494), cat('autocompact_buffer', 33000), cat('free_space', 129840)],
  messageBreakdown: { toolCallTokens: 41641, toolResultTokens: 73982, attachmentTokens: 58694, assistantMessageTokens: 52754, userMessageTokens: 33765, unattributedTokens: 26658,
    toolCallsByType: [{ name: 'Bash', callTokens: 37940, resultTokens: 63280 }, { name: 'Read', callTokens: 245, resultTokens: 6520 }, { name: 'Agent', callTokens: 1958, resultTokens: 2008 }, { name: 'SendMessage', callTokens: 1015, resultTokens: 222 }, { name: 'mcp__brave__brave', callTokens: 50, resultTokens: 1500 }, { name: 'mcp__ccd__x', callTokens: 1, resultTokens: 2 }],
    attachmentsByType: [{ name: 'hook_success', tokens: 23148 }, { name: 'mcp_instructions_delta', tokens: 9182 }, { name: 'deferred_tools_record', tokens: 8492 }, { name: 'deferred_tools_delta', tokens: 8060 }, { name: 'hook_blocking_error', tokens: 1423 }, { name: 'thinking_drop', tokens: 135 }] },
});
const sum = list => list.reduce((n, x) => n + x.tokens, 0);

const popup = `<div id=pop role=dialog style="width:360px;background:#2a2438;border-radius:12px;padding:8px 0"><div data-usage-bars=popover><div>Context</div><div id=box><div id=head><div><span>90% used</span><span data-rail-context-summary>337K / 500K</span></div><div>meter</div></div><div id=setting>Auto-compact at <button role=combobox>80%</button></div><div id=list>Added since update 236.9K</div></div><div id=foot>Compacted 2 hours ago</div></div></div>`;
const html = `<!doctype html><meta charset=utf8><style>body{background:#1a1722;color:#ddd;font:14px system-ui}</style><button id=b aria-haspopup=dialog aria-expanded=false>o</button><button id=other aria-haspopup=dialog aria-expanded=true aria-controls=none>x</button><div id=host></div>
<script>
  var asked = [], answer = null, chat = 'local_1';
  window['claude.web'] = { LocalSessions: { getContextUsage: function (id, o) { asked.push(id + ' ' + o.detail); return typeof answer === 'function' ? answer() : Promise.resolve(answer); } } };
  function react(id) { var el = document.getElementById('b'), top = { stateNode: {} }, f = { memoizedProps: { sessionRef: { id: id } }, return: top }; top.child = f; top.stateNode.current = top; el['__reactFiber$x'] = f; }
  react(chat);
  // Opens like Claude's: a few frames after the press, and pressing again shuts it.
  document.getElementById('b').onclick = function () { var b = this, on = b.getAttribute('aria-expanded') === 'true'; setTimeout(function () { b.setAttribute('aria-expanded', String(!on)); b.setAttribute('aria-controls', 'pop'); document.getElementById('host').innerHTML = on ? '' : ${JSON.stringify(popup)}; }, 60); };
</script>`;

(async () => {
  const r = rowsOf(real());
  assert.deepEqual(r.rows.map(x => [x.id, x.tokens]), [['work', 115623], ['talk', 86519], ['extra', 58694], ['always', 49666], ['unknown', 26658]]);
  assert.equal(sum(r.rows), 337160, 'every token once'); for (const x of r.rows) if (x.parts.length) assert.equal(sum(x.parts), x.tokens, x.id);
  assert.deepEqual([r.limit, r.compacts], [467000, true]);
  assert.deepEqual(r.rows[0].parts.map(p => p.name), ['Commands', 'Files read', 'Helper agents', 'brave', 'Other']);
  assert.equal(r.rows[2].parts[0].name, 'Your hooks'); assert.equal(r.rows[2].parts[0].tokens, 24571);
  // The copy of the instructions is in the attachments, but was counted already: the same rows as without it.
  const copy = real(); copy.messageBreakdown.attachmentTokens += 18000; copy.messageBreakdown.attachmentsByType.push({ name: 'prompt_snapshot', tokens: 18000 }); assert.deepEqual(rowsOf(copy), r);
  // A new kind that Claude adds one day is not lost, and what doesn't add up is not shown.
  const more = real(); more.categories.push(cat('brand_new', 1000)); more.totalTokens += 1000; assert.equal(sum(rowsOf(more).rows), 338160); assert.equal(rowsOf(more).rows.at(-1).tokens, 27658);
  const less = real(); less.totalTokens = 100000; assert.equal(rowsOf(less), null);
  for (const bad of [null, undefined, {}, { ...real(), messageBreakdown: undefined }, { ...real(), categories: null }]) assert.equal(rowsOf(bad), null);
  const off = real(); off.isAutoCompactEnabled = false; assert.deepEqual([rowsOf(off).limit, rowsOf(off).compacts], [500000, false]);
  assert.deepEqual([999, 1849, 9949, 9950, 115623, 999499, 999500, 1.2e6].map(short), ['999', '1.8K', '9.9K', '10K', '116K', '999K', '1.0M', '1.2M']);

  const page = await edge(html, { width: 420, height: 520, shots: process.argv[2] }), { ev, nap } = page, made = [];
  const wc = { isDestroyed: () => false, getURL: () => 'https://claude.ai/x', on: () => made.push(1), once: () => made.push(1), removeListener: () => made.pop(), executeJavaScript: c => ev(c.replaceAll('SURE = 5000', 'SURE = 700')) };
  const logs = [], plugin = require(DIR), ctx = { pluginDir: DIR, log: t => logs.push(t), electron: { app: { on() {}, removeListener() {} }, webContents: { getAllWebContents: () => [wc] } } };
  const seen = sel => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});return !!e&&e.getBoundingClientRect().height>0})()`), text = () => ev(`(document.querySelector('.vc-ctx')||{innerText:''}).innerText`);
  const put = u => ev(`answer=${JSON.stringify(u)};0`), press = async () => { await page.click('#b'); await nap(200); };
  try {
    plugin.start(ctx); await nap(60); await put(real());
    await press();
    assert.deepEqual(await ev('asked'), ['local_1 full']);
    assert(/^130K left\s+72% full/.test(await text()), await text());
    assert.deepEqual([await seen('#head'), await seen('#list'), await seen('#setting'), await seen('#foot')], [false, false, true, true], 'its controls stay');
    assert.equal(await ev(`document.querySelectorAll('.vc-row').length`), 5); assert.equal(await ev(`document.querySelector('.vc-ctx').scrollWidth<=360`), true);
    await page.shot('context');
    await page.click('[data-key=work]'); assert(/Commands\s*101K/.test(await text())); await page.shot('context-open');
    await page.click('[data-key=work]'); assert(!/Commands\s*101K/.test(await text()));
    // Claude's own list, and back.
    await page.click('.vc-foot button'); assert.deepEqual([await seen('#head'), await seen('#list')], [true, true]); await page.shot('context-claude');
    await page.click('.vc-foot button'); assert.deepEqual([await seen('#head'), await seen('#list')], [false, false]);
    // The chat goes on while it is open.
    const later = real(); later.totalTokens = 480000; later.messageBreakdown.toolResultTokens += 142840; await put(later);
    await ev(`document.querySelector('[data-rail-context-summary]').textContent='480K / 500K';0`); await nap(5400);
    assert(/^Compacts next\s+100% full/.test(await text())); assert.equal((await ev('asked')).length, 2);
    await nap(5200); assert.equal((await ev('asked')).length, 2, 'not asked without a change');
    // With the keyboard: still at the same place when it is drawn anew.
    const focus = () => ev(`document.activeElement.dataset.key||document.activeElement.tagName`), changed = n => ev(`document.querySelector('[data-rail-context-summary]').textContent='${n}';0`);
    await ev(`document.querySelector('[data-key=talk]').focus()`); await changed('481K'); await nap(5400); assert.equal((await ev('asked')).length, 3); assert.equal(await focus(), 'talk');
    await ev(`document.querySelector('[data-key=swap]').click()`); await ev(`document.querySelector('[data-key=swap]').focus();document.querySelector('[data-key=swap]').click()`); assert.equal(await focus(), 'swap');
    // A later count fails: the old one goes, and Claude's list is back.
    for (const code of ['answer=null', `answer=()=>Promise.reject(new Error('x'))`, `answer=${JSON.stringify(less)}`]) {
      await ev(code + ';0'); await changed('482K'); await nap(5400); assert.deepEqual([await seen('.vc-ctx'), await seen('#head'), await seen('#list')], [false, true, true], code.slice(0, 40));
      await put(real()); await press(); await press(); assert(await seen('.vc-ctx'));
    }
    // Shut and opened again.
    await press(); assert.equal(await seen('.vc-ctx'), false); await put(real()); await press(); assert(await seen('.vc-ctx')); await press();
    // No count, a broken one, or an error: Claude's list is there.
    for (const code of ['answer=null', 'answer={}', `answer=()=>Promise.reject(new Error('x'))`, `answer=()=>{throw new Error('x')}`]) {
      await ev(code + ';0'); await press(); assert.deepEqual([await seen('.vc-ctx'), await seen('#head'), await seen('#list')], [false, true, true], code); await press();
    }
    // While it counts, Claude's list can be had. An answer for a popup that is shut changes nothing.
    await ev(`answer=()=>new Promise(r=>{window.late=r});0`); await press(); assert(/^Counting/.test(await text())); await page.click('[data-key=swap]'); assert(await seen('#list'));
    await press(); await ev(`react('local_9')`); await put({ ...real(), totalTokens: 340000 }); await press(); await ev(`late(${JSON.stringify(real())})`); await nap(60); assert(/^127K left/.test(await text())); await press(); await ev(`react('local_1')`);
    // Claude's lists come later than the headline, and without them its setting is not taken for a list.
    await put(real()); await press(); await ev(`(()=>{const l=document.getElementById('list');l.remove();window.kept=l;return 0})()`); await nap(50); assert(await seen('#setting'));
    await ev(`(()=>{const l=kept.cloneNode(true);l.removeAttribute('data-venclave-off');document.getElementById('box').append(l);return 0})()`); await nap(50); assert.equal(await seen('#list'), false); await press();
    // A cloud chat can't be asked: nothing changes.
    await ev(`react('session_1')`); const n = (await ev('asked')).length; await press(); assert.equal((await ev('asked')).length, n); assert(await seen('#list')); await press(); await ev(`react('local_2')`);
    // Off while it is open.
    await put(real()); await press(); assert(await seen('.vc-ctx')); plugin.stop(); await nap(60);
    assert.deepEqual([await seen('.vc-ctx'), await seen('#head'), await seen('#list'), await ev('typeof window.__VenclaveContext'), made.length], [false, true, true, 'undefined', 0]);
    // The Context popup without its numbers is told. A closed one, another's popup, or a chat not begun yet is no fault.
    plugin.start(ctx); await nap(60);
    const look = async js => { await ev(`${js};document.body.append(document.createElement('i'));0`); await nap(1400); return logs.filter(l => /Context popup" is missing/.test(l)); };
    const open = on => `document.getElementById('b').setAttribute('aria-expanded','${on}')`;
    assert.deepEqual(await look(`document.getElementById('host').innerHTML='<div id=pop>new</div>';var b=document.getElementById('b');b.setAttribute('aria-label','Context window');b.setAttribute('aria-controls','pop');${open(true)}`), [], 'no open chat');
    assert.deepEqual(await look(`${open(false)};document.body.insertAdjacentHTML('beforeend','<div class=dframe-pane><div class=epitaxy-prompt data-session-id=local_1></div></div>')`), [], 'closed, and another button is open');
    const told = await look(open(true));
    assert.equal(told.length, 1, logs.join()); assert.match(told[0], /Without it: the short view/);
    plugin.stop(); await nap(60);
    console.log('context ok');
  } finally { await page.close(); }
})().catch(e => { console.log(e.stack.slice(0, 1000)); process.exit(1); });
