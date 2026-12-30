// Files get to the phone and from it in a chat on a further account: what the chat's add-on changes, and what the app is asked.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { uploader } = require('../plugins/_core/PhoneFiles/upload');
const { inbox, missing, safe } = require('../plugins/_core/PhoneFiles/fetch');
const { register } = require('../plugins/_core/PhoneFiles/engine/hooks/files.ts');
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-files-')), file = path.join(home, 'a.png');
  fs.writeFileSync(file, 'picture');
  try {
    // What the app is asked.
    const asked = [];
    let refuse = null, answer = { file_uuid: ID };
    const own = { x: () => 1, q: async function (t) { asked.push(t); if (refuse) return { refused: refuse }; return (f, signal) => { asked.push([`${''}/api/oauth/file_upload`, f.name, String(f.bytes), !!signal]); return answer; }; } };
    const app = { sessions: new Map([['a', { cliSessionId: 's2', model: 'claude-2:claude-opus-5-6' }], ['b', { cliSessionId: 's1', model: 'claude-opus-5-6' }], ['c', { cliSessionId: 'sc', model: 'codex:gpt-6' }]]), managerOAuthAccount: () => ({ accountUuid: 'one', orgId: 'org' }) };
    let rule, screen;
    Object.assign(own, { r: function (t) { return t === 'download' && 'chat_file_store_download' ? rule : 'asked wrong'; }, n: async function (org) { return org === 'org' ? screen : 'another organization on screen'; } });
    const { send: up, allowed } = uploader({ other: { exports: { q: () => 0 } }, it: { exports: own } }, () => { throw Error('not needed'); }), signal = AbortSignal.timeout(5000);
    assert.equal(await up(app, 's2', file, signal), ID);
    assert.deepEqual(asked, [{ accountUuid: 'one', orgUuid: 'org' }, ['/api/oauth/file_upload', 'a.png', 'picture', true]]);
    asked.length = 0;
    for (const [session, at] of [['s1', file], ['sc', file], ['gone', file], [null, file], ['s2', 'a.png'], ['s2', home], ['s2', path.join(home, 'none')]]) await assert.rejects(up(app, session, at, signal));
    await assert.rejects(up({ ...app, managerOAuthAccount: () => undefined }, 's2', file, signal), /not signed in/);
    await assert.rejects(up(null, 's2', file, signal));
    assert.equal(asked.length, 0, 'the app is not even asked');
    refuse = 'hipaa'; await assert.rejects(up(app, 's2', file, signal), /hipaa/); refuse = null; answer = { refused: 'failed' }; await assert.rejects(up(app, 's2', file, signal), /failed/);
    await assert.rejects(uploader({}, () => null).send(app, 's2', file, signal), /not found/, 'an app that works in another way');

    // What the add-on changes.
    const hooks = {};
    register((event, a, b) => { hooks[event] = b ?? a; return { catch() {} }; });
    const calls = [], token = 'a'.repeat(64);
    let reply = () => ({ ok: true, text: ID }), bridge = JSON.stringify({ port: 1234, token });
    const $ = { fs: { read: async () => { if (!bridge) throw Error(); return bridge; } }, plugin: { root: '/x' }, session: { id: async () => 's2' }, http: { fetch: async (url, init) => { calls.push([url, init.headers.authorization]); return reply(url); } } };
    const run = done => hooks['tool.call']($, { tool: 'SendUserFile' }, async () => done);
    const bad = p => ({ path: p, size: 1, isImage: true, upload_error: 'upload failed: server returned 403', upload_error_code: '403' }), good = { path: '/ok', size: 1, isImage: false, file_uuid: 'x' };
    const before = { ref: 1, text: 't', result: { caption: 'c', attachments: [bad('C:/a b.png'), good] } };
    assert.deepEqual(await run(before), { result: { caption: 'c', attachments: [{ path: 'C:/a b.png', size: 1, isImage: true, file_uuid: ID }, good] } });
    assert.equal(calls.length, 1); assert.equal(calls[0][1], 'Bearer ' + token); assert.deepEqual(Object.fromEntries(new URL(calls[0][0]).searchParams), { session: 's2', path: 'C:/a b.png' });
    for (const same of [{ deny: 'no' }, { isError: true, result: 'x' }, { result: { attachments: [good] } }, { result: {} }, { result: undefined }]) assert.equal(await run(same), same, 'nothing to do');
    for (const no of ['upload disabled: uploading file contents to Anthropic servers is not permitted under this privacy configuration', 'upload failed: this computer signed in to a different Claude account or organization. Switch back and restart Remote Control',
      'not sent: it can hold text from claude.ai chats or chat memory', 'upload failed: server returned 413', 'upload failed: server returned 4031']) { const its = { result: { attachments: [{ ...bad('/x'), upload_error: no }] } }; assert.equal(await run(its), its, 'a real no: ' + no); }
    assert.equal(calls.length, 1);
    for (const no of [() => ({ ok: false, text: '' }), () => ({ ok: true, text: 'odd' }), () => { throw Error('gone'); }]) { reply = no; assert.equal(await run(before), before, 'stays as it was'); }
    bridge = ''; assert.equal(await run(before), before); bridge = JSON.stringify({ port: 'x', token }); assert.equal(await run(before), before);
    bridge = JSON.stringify({ port: 1234, token }); reply = url => ({ ok: /two/.test(url), text: ID });
    const half = await run({ result: { attachments: [bad('/one'), bad('/two')] } }); assert.ok(half.result.attachments[0].upload_error && half.result.attachments[1].file_uuid === ID && !half.result.attachments[1].upload_error);

    // Whether the app may fetch.
    assert.equal(await allowed('org'), true); assert.equal(await allowed('else'), false);
    rule = 'hipaa'; assert.equal(await allowed('org'), false); rule = undefined; screen = { refused: 'refused' }; assert.equal(await allowed('org'), false); screen = undefined;
    assert.equal(await uploader({}, () => null).allowed('org'), false, 'an app that works in another way');

    // Files from the phone: what Claude Code says is missing.
    const F = n => `0f8fad5b-d9cb-469f-a165-70867728950${n}`, LOST = '[attachment did not arrive] [A file could not be downloaded: HTTP 403]';
    const report = (ids, code = 'download', of) => ({ type: 'system', subtype: 'file_attachments_missing', message_uuid: of, files: [].concat(ids).map(n => n === null ? null : { file_uuid: F(n), reason: code }) });
    assert.deepEqual(missing(report([1, 2], 'download', 'm')), { of: 'm', total: 2, ids: [F(1), F(2)] });
    assert.deepEqual(missing(report(1, 'not_found')), { of: undefined, total: 1, ids: [] }); assert.deepEqual(missing(report([null, 1])).ids, [F(1)]);
    assert.deepEqual(missing({ type: 'system', subtype: 'file_attachments_missing', files: [{ file_uuid: '../x', reason: 'download' }] }).ids, []);
    for (const no of [null, {}, { type: 'user', file_attachments: [{ file_uuid: F(1) }] }, { type: 'system', subtype: 'file_attachments_missing' }]) assert.equal(missing(no), null);
    for (const name of ['../../a.png', 'C:\\x\\a.png', 'a:b?.png', '...', 'a"b.png', 'x'.repeat(400) + '.png', 'a. .']) { const n = safe(F(1), name); assert.ok(/^[0-9a-f]{8}-[^\\/:*?"<>|\n]{1,120}$/.test(n) && !/[. ]$/.test(n), n); }

    const png = Buffer.from('89504e470d0a1a0a0000000d', 'hex');
    assert.match(safe(F(1), '', png), /-file\.png$/); assert.match(safe(F(1), 'a.jpeg', png), /-a\.jpeg$/); assert.match(safe(F(1), 'photo', Buffer.from([255, 216, 255, 224])), /-photo\.jpg$/); assert.match(safe(F(1), '', Buffer.from('text')), /-file$/);
    const own2 = '0f8fad5b-d9cb-469f-a165-aaaaaaaaaaaa', root = path.join(home, 'uploads'), urls = [];
    const chats = { ...app, sessions: new Map([['a', { cliSessionId: own2, model: 'claude-2:claude-opus-5-6' }], ['b', { cliSessionId: F(9), model: 'claude-opus-5-6' }]]) };
    const served = (name, more) => new Response('bytes', { headers: { 'content-disposition': `attachment; filename*=utf-8''${encodeURIComponent(name)}`, ...more } });
    let time = 1000, may = true, web = url => served(url.at(-10) + '.png');
    const box = inbox({ fetch: async (url, init) => { urls.push([url, init.redirect]); return web(url); }, allowed: async () => may, root, now: () => time, wait: 60 });
    const hear = (m, sessionId = 'a') => box.hear(chats, { sessionId, message: m }), take = (count = 1) => box.take(chats, own2, count, signal), names = got => got.map(f => path.basename(f).slice(9));
    hear(report(1, 'download', 'm1')); hear(report(1, 'download', 'm1'));
    const [first, ...more] = await take();
    assert.equal(more.length, 0); assert.equal(fs.readFileSync(first, 'utf8'), 'bytes'); assert.equal(path.dirname(first), path.join(root, own2)); assert.match(first, /-1\.png$/);
    assert.deepEqual(urls, [[`https://claude.ai/api/organizations/org/files/${F(1)}/contents`, 'error']]);
    hear(report(1, 'download', 'm1'));
    const soon = take(); setTimeout(() => hear(report(2)), 20); assert.deepEqual(names(await soon), ['2.png'], 'a report a little later');
    // Every file stays with its own message.
    await assert.rejects(take(), /did not say/); hear(report(3)); hear(report(4)); assert.deepEqual(names(await take()), ['4.png'], 'a report that came too late');
    hear(report(5)); hear(report(6)); assert.deepEqual(await take(0), []); assert.deepEqual(names(await take()), ['6.png'], 'after a message with another error');
    hear(report([1, 2])); await assert.rejects(take(1), /another message/); hear(report([2, 3])); assert.deepEqual(names(await take(2)), ['2.png', '3.png'], 'only what is missing of three');
    hear(report(7)); time += 200000; const before2 = urls.length; await assert.rejects(take(), /did not say/, 'an old one'); assert.equal(urls.length, before2); time += 200000;
    hear(report(9), 'b'); await assert.rejects(box.take(chats, F(9), 1, signal), /further account/, 'a chat on the first account has its own way');
    hear(report(4)); may = false; await assert.rejects(take(), /may not/); may = true;
    for (const no of [() => new Response('', { status: 404 }), () => new Response('<html>', { headers: { 'content-type': 'text/html' } }), () => { throw Error('gone'); }, () => new Response('')]) { web = no; hear(report(5)); assert.deepEqual(await take(), []); }
    web = url => { if (url.includes(F(2))) throw Error('gone'); return served('../../a%.html', { 'content-type': 'text/html', 'x-served-file-size': '5' }); };
    hear(report([1, 2])); const some = await take(2); assert.equal(some.length, 1, 'the others still come'); assert.equal(path.dirname(some[0]), path.join(root, own2)); assert.match(some[0], /-a_\.html$/);

    // What the message then says.
    const submit = async e => { let got; await hooks['prompt.submit']($, e, async x => { got = x; return x; }); return got; };
    calls.length = 0; reply = () => ({ ok: true, text: JSON.stringify(['C:/u/a b.png']) });
    let msg = await submit({ text: LOST + ' look at this', context: ['c'] });
    assert.equal(msg.text, '@"C:/u/a b.png" look at this'); assert.equal(msg.context.length, 2); assert.match(msg.context[1], /C:\/u\/a b\.png/); assert.equal(new URL(calls[0][0]).pathname, '/missing');
    msg = await submit({ text: LOST }); assert.equal(msg.text, '@"C:/u/a b.png" ');
    msg = await submit({ text: '@"C:/ok.png" ' + LOST.replace('[attachment', '[2 of 3 attachments') + ' both' }); assert.equal(msg.text, '@"C:/ok.png" @"C:/u/a b.png" [1 of 2 attachments did not arrive] both'); assert.equal(new URL(calls.at(-1)[0]).searchParams.get('count'), '2');
    calls.length = 0;
    for (const same of [{ text: 'hello' }, { text: 'why does it say ' + LOST }, { text: LOST + ' x', command: { name: 'x' } }]) assert.equal(await submit(same), same);
    assert.equal(calls.length, 0, 'an ordinary message asks nothing');
    reply = () => ({ ok: true, text: '[]' }); const gone = { text: LOST.replace('403', '404') + ' x' }; assert.equal(await submit(gone), gone); assert.equal(new URL(calls[0][0]).searchParams.get('count'), '0', 'another error only says that it is through');
    for (const no of [() => ({ ok: false, text: '' }), () => ({ ok: true, text: 'odd' }), () => ({ ok: true, text: '[]' })]) { reply = no; const e = { text: LOST + ' x' }; assert.equal(await submit(e), e); }
    console.log('phonefilestest ok');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
})().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
