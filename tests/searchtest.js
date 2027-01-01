const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const { Store } = require('../plugins/ChatSearch/store');
const edge = require('./edge');
// Also: node tests/searchtest.js <folder for pictures> <saved dialog.json> <css>
const [, , shots = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'searchtest-')), fixture = path.join(__dirname, 'searchdialog.json'), css] = process.argv;
const plugin = path.resolve(__dirname, '../plugins/ChatSearch');
const row = (content, extra) => JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content }, ...extra }) + '\n';

async function main() {
  fs.mkdirSync(shots, { recursive: true });
  const home = fs.mkdtempSync(path.join(shots, 'data-'));
  const dir = path.join(home, 'project'), db = path.join(home, 'test.db');
  fs.mkdirSync(dir);
  const chat = path.join(dir, '12345678-1234-1234-1234-123456789abc.jsonl');
  fs.writeFileSync(db, 'broken database');
  const store = new Store(db, home);
  const name = '12345678-1234-1234-1234-123456789abc', hits = (text, chats = [name]) => store.search(text, chats).length;
  try {
    const first = row('Café near the window <system-reminder>private note</system-reminder>');
    fs.writeFileSync(chat, first + row('ignored metadata', { isMeta: true }) + row([{ type: 'tool_result', content: 'ignored result' }]) + row('unfinished').trimEnd());
    await store.refresh();
    assert.equal(hits('"cafe" - * NEAR'), 1);
    for (const text of ['unfinished', 'private', 'metadata', 'result', '* - "']) assert.equal(hits(text), 0);
    fs.appendFileSync(chat, '\n'); await store.refresh(); assert.equal(hits('unfinished'), 1);
    fs.writeFileSync(chat, row('replacement')); await store.refresh();
    assert.equal(hits('cafe'), 0); assert.equal(hits('replacement'), 1);
    fs.writeFileSync(chat, row('same length')); await store.refresh();
    assert.equal(hits('replacement'), 0); assert.equal(hits('same length'), 1);
    const late = kind => JSON.stringify({ type: 'attachment', timestamp: new Date().toISOString(), attachment: { type: 'queued_command', prompt: [{ type: 'text', text: 'typed late by ' + kind }], origin: { kind } } }) + '\n';
    fs.appendFileSync(chat, late('human') + late('task') + row('<command-name>/wrapping</command-name>')); await store.refresh();
    assert.equal(hits('late human'), 1); assert.equal(hits('late task'), 0); assert.equal(hits('wrapping'), 0);
    // Fifty newer chats that the app doesn't have take nobody's place.
    const others = Array.from({ length: 50 }, (_, i) => path.join(dir, `00000000-0000-0000-0000-0000000000${10 + i}.jsonl`));
    others.forEach(f => fs.writeFileSync(f, row('same length', { timestamp: '2099-01-01T00:00:00Z' }))); await store.refresh();
    assert.equal(hits('same length'), 1); assert.equal(hits('same length', []), 0); others.forEach(f => fs.unlinkSync(f));
    fs.appendFileSync(chat, row('xylophonequartz')); await store.refresh(); assert.equal(hits('xylophonequartz'), 1);
    const onDisk = () => ['', '-wal'].some(end => fs.existsSync(db + end) && fs.readFileSync(db + end).includes('xylophonequartz'));
    fs.unlinkSync(chat); await store.refresh(); assert.equal(hits('same length'), 0); assert.equal(onDisk(), false, 'words of a deleted chat stay in the file');
  } finally { store.close(); }

  const html = JSON.parse(fs.readFileSync(fixture, 'utf8')).empty;
  const script = ['../_core/Claude/find.js', '../_core/Claude/Page/search.js', 'page.js'].map(f => fs.readFileSync(path.join(plugin, f), 'utf8')).join('\n');
  const page = await edge(`<meta charset="utf-8"><style>${css ? fs.readFileSync(css, 'utf8') : ''}</style>${html}<script>${script}</script>`, { shots });
  const field = 'document.querySelector("#command-palette-input")';
  const group = 'document.querySelector("[data-chat-search]")';
  const result = [{ id: 'local_example', title: '<Example>', before: 'Before ', hit: 'café', after: ' after', at: Date.now() - 400000 }];
  try {
    await page.ev('window.__VenclaveChatSearch.next()');
    const request = await page.ev(`${field}.value='cafe';${field}.dispatchEvent(new Event('input',{bubbles:true})); window.__VenclaveChatSearch.next()`);
    await page.ev(`window.__VenclaveChatSearch.show(${request.id},${JSON.stringify(result)})`);
    assert.equal(await page.ev(`${group}?.querySelector('mark').textContent`), 'café');
    await page.ev(`const list=document.querySelector('#command-palette-results'); const copy=list.cloneNode(true); copy.querySelector('[data-chat-search]').remove(); list.replaceWith(copy); 0`);
    assert.equal(await page.ev(`!!${group}`), true);
    // While something is typed, Claude's list has no headings.
    await page.ev(`document.querySelector('#command-palette-results').outerHTML=${JSON.stringify(JSON.parse(fs.readFileSync(fixture, 'utf8')).typed)};0`);
    assert.equal(await page.ev(`${group}?.querySelector('mark').textContent`), 'café');
    await page.ev(`${field}.focus(); const native=[...document.querySelectorAll('#command-palette-results [role=option]:not([data-chat-search] *)')]; native.forEach((el,i)=>el.setAttribute('aria-selected',String(i===native.length-1)));0`);
    await page.key('ArrowDown', 40);
    assert.equal(await page.ev(`${group}.querySelector('[role=option]').getAttribute('aria-selected')`), 'true');
    await page.key('ArrowUp', 38);
    assert.equal(await page.ev(`${group}.querySelector('[role=option]').getAttribute('aria-selected')`), 'false');
    await page.key('ArrowDown', 40); await page.key('Enter', 13);
    assert.equal((await page.ev('window.__VenclaveChatSearch.next()')).openChat, 'local_example');
    // Ours is chosen, then the mouse goes to one of Claude's: Enter is Claude's again.
    await page.ev(`document.querySelector('#command-palette-results [role=option]:not([data-chat-search] *)').dispatchEvent(new PointerEvent('pointermove',{bubbles:true}));0`);
    assert.equal(await page.ev(`${group}.querySelector('[role=option]').getAttribute('aria-selected')`), 'false');
    await page.click('[data-chat-search] button');
    assert.equal((await page.ev('window.__VenclaveChatSearch.next()')).openChat, 'local_example');
    for (const theme of ['dark', 'light']) {
      await page.ev(`document.documentElement.dataset.theme=${JSON.stringify(theme)}; document.documentElement.style.colorScheme=${JSON.stringify(theme)};0`);
      await page.shot(theme);
    }
    await page.ev(`window.longTasks=[];new PerformanceObserver(l=>longTasks.push(...l.getEntries().map(e=>e.duration))).observe({type:'longtask'});0`);
    fs.writeFileSync(chat, row('synthetic corpus with searchable words').repeat(250000));
    const delay = monitorEventLoopDelay({ resolution: 5 }); delay.enable();
    const before = performance.now();
    const worker = new Worker(path.join(plugin, 'worker.js'), { workerData: { root: home, file: path.join(home, 'worker.db') } });
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Index timed out')), 25000);
        worker.on('error', e => { clearTimeout(timer); reject(e); });
        worker.on('message', msg => { if (msg.refreshed) { clearTimeout(timer); resolve(); } });
        worker.postMessage({});
      });
      const lag = delay.max / 1e6, tasks = await page.ev('longTasks');
      console.log(`Synthetic index: ${Math.round(performance.now() - before)} ms, main loop delay ${lag.toFixed(1)} ms, page long tasks ${tasks.length}`);
      assert.ok(lag < 50); assert.equal(tasks.length, 0);
    } finally { delay.disable(); await worker.terminate(); }
    await page.ev('window.__VenclaveChatSearch.leave()');
    assert.equal(await page.ev(`!!${group}`), false);
  } finally { await page.close(); }
  console.log('ChatSearch checks passed');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
