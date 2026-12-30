// Files that Claude sends reach the phone in a chat on a further account: what the chat's add-on changes, and what the app is asked.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { uploader } = require('../plugins/_core/PhoneFiles/upload');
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
    const up = uploader({ other: { exports: { q: () => 0 } }, it: { exports: own } }, () => { throw Error('not needed'); }), signal = AbortSignal.timeout(5000);
    assert.equal(await up(app, 's2', file, signal), ID);
    assert.deepEqual(asked, [{ accountUuid: 'one', orgUuid: 'org' }, ['/api/oauth/file_upload', 'a.png', 'picture', true]]);
    asked.length = 0;
    for (const [session, at] of [['s1', file], ['sc', file], ['gone', file], [null, file], ['s2', 'a.png'], ['s2', home], ['s2', path.join(home, 'none')]]) await assert.rejects(up(app, session, at, signal));
    await assert.rejects(up({ ...app, managerOAuthAccount: () => undefined }, 's2', file, signal), /not signed in/);
    await assert.rejects(up(null, 's2', file, signal));
    assert.equal(asked.length, 0, 'the app is not even asked');
    refuse = 'hipaa'; await assert.rejects(up(app, 's2', file, signal), /hipaa/); refuse = null; answer = { refused: 'failed' }; await assert.rejects(up(app, 's2', file, signal), /failed/);
    await assert.rejects(uploader({}, () => null)(app, 's2', file, signal), /not found/, 'an app that works in another way');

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
    console.log('phonefilestest ok');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
})().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
