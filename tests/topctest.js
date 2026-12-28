// The ToThisPC plugin: its button in a page with title bars like Claude's, and the fetching with a stand-in for Claude Code.
//   node topctest.js [folder for pictures]
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), { execFileSync } = require('child_process');
const edge = require('./edge');
const DIR = path.join(__dirname, '../plugins/ToThisPC'), fetcher = require(DIR + '/fetch'), { bring, claudeCode, Refused } = fetcher;
const NEW = '01234567-89ab-4cde-8f01-23456789abcd', CLOUD = 'session_01Abc';

const bar = n => `<div class="pane"><div id=bar${n} class="epitaxy-titlebar-end"><button class="cds-btn" data-cds=Button data-cds-icon-only="" aria-label=Share data-titlebar-share-slot="" aria-haspopup=menu>S</button></div></div>`;
const html = `<!doctype html><meta charset=utf8><style>body{background:#1a1722;color:#ddd}.pane{height:60px}.epitaxy-titlebar-end{display:flex;gap:4px}.cds-btn{width:28px;height:28px;display:grid;place-items:center;background:none;border:0;color:inherit}</style>${[1, 2, 3].map(bar).join('')}
<script>
  // Like React: a root, a part that knows the chat, and the title bar, each with an old and a new copy.
  function show(n, id, old) {
    var el = document.getElementById('bar' + n), top = { stateNode: {} }, a = { memoizedProps: { sessionRef: { id: id } } }, z = { memoizedProps: { sessionRef: { id: old || id } } }, own = { memoizedProps: {} };
    a.alternate = z; z.alternate = a; a.return = z.return = top; a.child = z.child = own; own.return = old ? z : a;
    top.child = { memoizedProps: {}, sibling: a }; top.stateNode.current = top; el['__reactFiber$x'] = own;
  }
  show(1, 'local_1'); show(2, '${CLOUD}'); show(3, 'session_new', 'session_old');
</script>`;

(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'venclave-topc-')), git = (...a) => execFileSync('git', ['-C', home + '/work', ...a], { stdio: 'pipe' }).toString();
  const page = await edge(html, { width: 500, height: 300, shots: process.argv[2] }), { ev, nap } = page;
  try {
    // Fetching.
    fs.mkdirSync(home + '/work'); fs.mkdirSync(home + '/plain');
    git('init', '-q', '-b', 'main'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x');
    const stand = home + '/stand.js', does = code => fs.writeFileSync(stand, code), says = o => does(`require('fs').writeFileSync(${JSON.stringify(home + '/args')},JSON.stringify([process.argv.slice(2),process.cwd(),Object.keys(process.env)]));console.log(${JSON.stringify(JSON.stringify(o))})`);
    const go = (folder = 'work', chat = CLOUD) => bring({ command: process.execPath, before: [stand], chat, folder: path.join(home, folder) });
    process.env.CLAUDE_CODE_TEST = '1';
    const copies = () => git('worktree', 'list').trim().split('\n').length - 1, branches = () => git('branch', '--format=%(refname:short)').trim().split('\n');
    // What isn't saved, what is ignored and a rebase under way stay as they are: the chat gets its own copy.
    fs.writeFileSync(home + '/work/new.txt', 'mine'); fs.mkdirSync(home + '/work/.git/rebase-merge'); fs.mkdirSync(home + '/work/sub');
    says({ session_id: NEW, is_error: false }); const got = await go('work/sub', 'cse_01Abc');
    assert.equal(got.chat, NEW); assert.equal(got.code, false); assert(/^claude\/cloud-e01abc-/.test(got.branch), got.branch); assert.equal(path.dirname(got.folder), path.join(home, 'work', '.claude', 'worktrees'));
    assert.equal(fs.readFileSync(home + '/work/new.txt', 'utf8'), 'mine'); assert.equal(git('branch', '--show-current').trim(), 'main'); assert.equal(git('status', '--porcelain').trim(), '?? new.txt', 'the copies are not listed');
    fs.rmdirSync(home + '/work/.git/rebase-merge');
    const [args, at, env] = JSON.parse(fs.readFileSync(home + '/args'));
    assert.deepEqual(args.slice(0, 4), ['-p', '/cost', '--teleport', CLOUD]); assert.equal(fs.realpathSync(at), fs.realpathSync(got.folder)); assert(!env.includes('CLAUDE_CODE_TEST'));
    fs.rmSync(home + '/args');
    await assert.rejects(go('plain'), e => e instanceof Refused && /not a Git project/.test(e.message));
    assert(!fs.existsSync(home + '/args'));
    // A copy picked as the folder: the next one is made beside it. The cloud's branch came along: ours isn't needed.
    does(`require('child_process').execFileSync('git',['checkout','-q','-b','claude/from-cloud']);console.log(${JSON.stringify(JSON.stringify({ session_id: NEW }))})`);
    const second = await bring({ command: process.execPath, before: [stand], chat: CLOUD, folder: got.folder });
    assert.equal(second.code, true); assert.equal(second.branch, 'claude/from-cloud'); assert.equal(path.dirname(second.folder), path.dirname(got.folder)); assert.deepEqual(branches().sort(), ['claude/from-cloud', got.branch, 'main'].sort());
    assert.equal(fs.readFileSync(home + '/work/.git/info/exclude', 'utf8').split('/.claude/worktrees/').length, 2, 'written once');
    const were = copies();
    does(`console.error('\\x1b[31mRun claude --teleport from a checkout of a/b.c.\\x1b[0m');process.exit(1)`); await assert.rejects(go(), e => e instanceof Refused && /the project a\/b\.c\. Pick/.test(e.message));
    says({ session_id: '../../x', is_error: false, result: 'odd' }); await assert.rejects(go(), /odd/);
    says({ session_id: NEW, is_error: true, result: 'signed out' }); await assert.rejects(go(), /signed out/);
    does(''); await assert.rejects(go(), /no reason/);
    does(`console.log(${JSON.stringify(JSON.stringify({ session_id: NEW, is_error: true }))});console.error("Branch 'x' wasn't checked out.\\nThe prompt was not run.\\n");process.exit(1)`); await assert.rejects(go(), e => e.message === "Branch 'x' wasn't checked out.");
    assert.equal(copies(), were, 'no copies left of those that failed'); assert.equal(branches().length, 3);
    // Something in the copy already: it stays.
    does(`require('fs').writeFileSync('kept.txt','x');process.exit(1)`); await assert.rejects(go()); assert.equal(copies(), were + 1);
    // The copy itself can't be made: nothing of it is left. And it starts from the folder that was picked.
    const now = copies(), names = branches().length, hook = home + '/work/.git/hooks/post-checkout';
    fs.mkdirSync(path.dirname(hook), { recursive: true }); fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    says({ session_id: NEW }); await assert.rejects(go(), Refused); assert.equal(copies(), now); assert.equal(branches().length, names); fs.rmSync(hook);
    execFileSync('git', ['-C', got.folder, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'only here'], { stdio: 'pipe' });
    const third = await bring({ command: process.execPath, before: [stand], chat: CLOUD, folder: got.folder });
    assert.equal(git('log', '-1', '--format=%s', third.branch).trim(), 'only here');
    // The same when it fails later, or when the cloud's branch takes over: ours is not left, though main doesn't have its commit.
    const left = branches().length; does(`process.exit(1)`); await assert.rejects(bring({ command: process.execPath, before: [stand], chat: CLOUD, folder: got.folder })); assert.equal(branches().length, left);
    does(`require('child_process').execFileSync('git',['checkout','-q','-b','claude/again']);console.log(${JSON.stringify(JSON.stringify({ session_id: NEW }))})`);
    await bring({ command: process.execPath, before: [stand], chat: CLOUD, folder: got.folder }); assert.equal(branches().length, left + 1);
    // A hook links an ignored folder of the project into the copy. Failing early or late, what is in it stays.
    fs.mkdirSync(home + '/work/deps'); fs.writeFileSync(home + '/work/deps/precious.txt', 'mine'); fs.appendFileSync(home + '/work/.git/info/exclude', '\n/deps\n');
    const link = home.replace(/\\/g, '/') + '/link.js'; fs.writeFileSync(link, `require('fs').symlinkSync(${JSON.stringify(path.join(home, 'work', 'deps'))}, 'deps', 'junction')`);
    for (const code of [1, 0]) {
      const had = copies(); fs.writeFileSync(hook, `#!/bin/sh\n"${process.execPath.replace(/\\/g, '/')}" "${link}"\nexit ${code}\n`, { mode: 0o755 });
      does('process.exit(1)'); await assert.rejects(go(), Refused);
      assert.equal(copies(), had + 1, 'the copy with the link stays'); assert.equal(fs.readFileSync(home + '/work/deps/precious.txt', 'utf8'), 'mine');
    }
    fs.rmSync(hook);
    // The newest Claude Code, by number and not by letters.
    assert.throws(() => claudeCode(home), Refused);
    for (const v of ['2.1.99/a', '2.1.358/b', 'other/c']) { fs.mkdirSync(`${home}/claude-code/${v}`, { recursive: true }); fs.writeFileSync(`${home}/claude-code/${v}/claude.exe`, ''); }
    assert(claudeCode(home).includes('2.1.358'));

    // The button, with the plugin itself.
    const kept = {}, log = [], opened = [], boxes = [], ears = [], app = { getPath: () => home, on() {}, removeListener() {} };
    let folder = path.join(home, 'work');
    const wc = { isDestroyed: () => false, getURL: () => 'https://claude.ai/x', on: () => ears.push(1), once: () => ears.push(1), removeListener: () => ears.pop(), executeJavaScript: c => ev(c) };
    const dialog = { showOpenDialog: async (_w, o) => { boxes.push(o); return folder ? { filePaths: [folder] } : { canceled: true, filePaths: [] }; }, showMessageBox: async (_w, o) => { boxes.push(o); } };
    const ctx = { pluginDir: DIR, log: x => log.push(x), venclave: { get: async k => kept[k], set: async (k, v) => { kept[k] = v; } }, electron: { app, dialog, shell: { openExternal: async u => { opened.push(u); } }, BrowserWindow: { fromWebContents: () => ({}), getFocusedWindow: () => null }, webContents: { getAllWebContents: () => [wc] } } };
    fetcher.bring = o => { assert(o.command.includes('2.1.358')); return bring({ ...o, command: process.execPath, before: [stand] }); };
    const plugin = require(DIR), there = n => ev(`document.querySelectorAll('#bar${n} [data-venclave-pc]').length`), isBusy = n => ev(`document.querySelector('#bar${n} [data-venclave-pc]').getAttribute('aria-busy')`);
    plugin.start(ctx); await nap(100);
    assert.deepEqual([await there(1), await there(2), await there(3)], [0, 1, 1], 'only on cloud chats');
    assert.deepEqual(await ev(`(()=>{const b=document.querySelector('#bar2 [data-venclave-pc]');return [b.className,b.getAttribute('aria-label'),b.hasAttribute('aria-haspopup'),b.hasAttribute('data-titlebar-share-slot'),b.getBoundingClientRect().width]})()`), ['cds-btn', 'Continue on this PC', false, false, 28]);
    await page.shot('topc');
    // Folder not picked: nothing happens and the button is free again.
    const chosen = folder; folder = null; await page.click('#bar2 [data-venclave-pc]'); await nap(100);
    assert.equal(await isBusy(2), 'false'); assert.equal(boxes.length, 1); assert.deepEqual(opened, []);
    // Refused: said in a box.
    folder = path.join(home, 'plain'); await page.click('#bar2 [data-venclave-pc]'); await nap(600);
    assert(/not a Git project/.test(boxes.pop().detail)); assert.equal(await isBusy(2), 'false'); assert.equal(kept.folder, undefined);
    // Moved.
    says({ session_id: NEW, is_error: false });
    folder = chosen; await page.click('#bar3 [data-venclave-pc]'); assert.equal(await isBusy(3), 'true'); assert.equal(await isBusy(2), 'false');
    for (let i = 0; i < 60 && !opened.length; i++) await nap(100);
    await nap(100);
    assert.deepEqual(opened, ['claude://resume?session=' + NEW]); assert.equal(await isBusy(3), 'false'); assert.equal(kept.folder, chosen); assert(/no code came/.test(boxes.pop().message));
    // Two at once: the second is told to wait. Turned off meanwhile: the first still arrives.
    let pick; const quick = dialog.showOpenDialog; dialog.showOpenDialog = () => new Promise(r => { pick = r; });
    await page.click('#bar2 [data-venclave-pc]'); await page.click('#bar3 [data-venclave-pc]'); await nap(100); assert(/Another chat/.test(boxes.pop().detail)); assert.equal(await isBusy(3), 'false');
    pick({ filePaths: [chosen] }); await nap(50); plugin.stop(); for (let i = 0; i < 60 && opened.length < 2; i++) await nap(100); assert.equal(opened.length, 2);
    dialog.showOpenDialog = quick; await nap(100); plugin.start(ctx); await nap(100);
    // The pane shows another chat now: a new one from the cloud, and then one from here.
    assert.equal(await ev(`(()=>{const w=window.__VenclaveToThisPC.next();document.querySelector('#bar3 [data-venclave-pc]').click();return w})()`), 'session_new', 'not the chat that was there before');
    await ev(`show(3,'local_2')`); await nap(1100); assert.equal(await there(3), 0);
    // Claude draws its bar again without the button.
    await ev(`document.querySelector('#bar2 [data-venclave-pc]').remove()`); await nap(1100); assert.equal(await there(2), 1);
    // Off: nothing is left. On twice: still one button.
    plugin.stop(); await nap(100); assert.equal(await there(2), 0); assert.equal(ears.length, 0); assert.equal(await ev(`typeof window.__VenclaveToThisPC`), 'undefined');
    plugin.start(ctx); await nap(60); plugin.stop(); plugin.start(ctx); await nap(100); assert.equal(await there(2), 1); plugin.stop(); await nap(100);
    console.log('to this pc ok');
  } finally { await page.close(); fs.rmSync(home, { recursive: true, force: true }); }
})().catch(e => { console.log(e.stack.slice(0, 1200)); process.exit(1); });
