const assert = require('node:assert/strict');
const { open } = require('../plugins/ChatSearch/recall-tool');
const { register } = require('../plugins/_core/recall');
const { engines } = require('../plugins/_core/Claude/App/engines');

const own = '12345678-1234-1234-1234-123456789abc';
const other = '12345678-1234-1234-1234-123456789abd';
const past = '12345678-1234-1234-1234-123456789abe';
const sessions = () => new Map([['a', { cliSessionId: own, priorCliSessionIds: [past] }], ['b', { cliSessionId: other }]]);
const exact = '  caf\u00e9 \u{1f600}\r\n\n  end  \n';
const wide = 'x' + '\u{1f600}'.repeat(18000);
const long = exact.repeat(1800);
const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AQID' } };
const plugin = require('node:path').resolve(__dirname, '../plugins/ChatSearch/engine');

async function main() {
  const fixture = process.argv[2] && require(process.argv[2]);
  const real = fixture && await fixture.transcript(own, exact);
  const lookup = (ids, id) => {
    if (id === 'toolu_foreign') return ids.includes(other) ? 'foreign result' : null;
    assert.deepEqual(ids, [own, past]);
    if (real && id === 'toolu_exact') return real.recall(ids, id);
    return { toolu_exact: exact, toolu_long: long, toolu_wide: wide, toolu_image: [image],
      toolu_hugeimage: [{ ...image, source: { ...image.source, data: 'A'.repeat(25_000) } }],
      toolu_pending: { pending: true }, toolu_changed: { changed: true }, toolu_ambiguous: { ambiguous: true } }[id] ?? null;
  };
  let bridge = await open(sessions, lookup);
  const nativeFolder = 'E:\\A Space \\d\u00e9p\u00f4t \\M\u00fcnchen';
  const off = register(() => bridge && ({ folder: plugin, env: bridge.env(own) }));
  const childProcess = { spawn(file, args, { env }) { return { args, env }; } };
  const native = { startProcess(start) { return start; } };
  const port = { postMessage(message) { return message; } };
  const agents = require('path').join(__dirname, '../plugins/SmartRouter/engine');   // any folder Claude would take
  const detach = engines({ childProcess, native, ports: [port] }, model => model === 'deepseek-flash', () => ({}), agents);
  const start = model => childProcess.spawn('claude-code/test/claude.exe', ['--output-format', 'stream-json', '--model', model, '--session-id', own], { env: {} });
  const launch = start('deepseek-flash');
  const ask = (route, session = own, token = launch.env.VENCLAVE_RECALL_TOKEN) => fetch(
    `http://127.0.0.1:${launch.env.VENCLAVE_RECALL_PORT}/${route}&session=${session}`,
    { method: 'POST', headers: { authorization: `Bearer ${token}` } });
  try {
    assert(launch.args.includes(plugin));
    const message = port.postMessage({ type: 'spawn', command: 'claude-code/test/claude.exe', args: launch.args.slice(0, 6), env: {} });
    assert.deepEqual(message.args, launch.args);
    assert.deepEqual(message.env, launch.env);
    assert(!start('claude-opus-5-6').args.includes(plugin));
    assert.equal((await ask('ready?')).status, 204);
    assert.equal(await (await ask('recall?id=toolu_exact')).json(), exact);
    assert.deepEqual(await (await ask('recall?id=toolu_image')).json(), [{ type: 'image', mimeType: 'image/png', data: 'AQID' }]);
    assert.match(await (await ask('recall?id=toolu_hugeimage')).json(), /cannot return this picture/);
    let text = '', from = 1;
    while (from) {
      const page = await (await ask(`recall?id=toolu_long&from=${from}`)).json();
      const header = /^lines (\d+) to \d+ of \d+(?:, go on with from: (\d+))?\n/.exec(page);
      assert.equal(Number(header?.[1]), from);
      const next = Number(header[2] || 0);
      assert(next === 0 || next > from);
      text += page.slice(header[0].length);
      from = next;
    }
    assert.equal(text, long);
    let rebuilt = '', piece = 1;
    while (piece) {
      const page = await (await ask(`recall?id=toolu_wide&part=${piece}`)).json();
      const header = /^line 1, part (\d+) of \d+(?:, go on with from: 1, part: (\d+))?\n/.exec(page);
      assert.equal(Number(header?.[1]), piece);
      const next = Number(header[2] || 0);
      assert(next === 0 || next === piece + 1);
      const payload = page.slice(header[0].length);
      assert.equal(Buffer.from(payload).toString(), payload);
      rebuilt += payload;
      piece = next;
    }
    assert.deepEqual(Buffer.from(rebuilt), Buffer.from(wide));
    assert.match(await (await ask('recall?id=toolu_foreign')).json(), /not found/);
    assert.equal((await ask('recall?id=toolu_exact', other)).status, 404);
    assert.equal((await ask('recall?id=toolu_exact', own, '0'.repeat(64))).status, 404);
    for (const [key, expected] of [['pending', /pending/], ['changed', /changed/], ['unknown', /not found/], ['ambiguous', /different outputs/]]) {
      assert.match(await (await ask(`recall?id=toolu_${key}`)).json(), expected);
    }
    if (fixture) await fixture(start, own, exact);
    bridge.close();
    bridge = undefined;
    assert(!start('deepseek-flash').args.includes(plugin));
    assert.equal((await ask('recall?id=toolu_exact')).status, 404, 'off');
    const thief = require('node:http').createServer();
    await assert.rejects(new Promise((resolve, reject) => thief.once('error', reject).listen(Number(launch.env.VENCLAVE_RECALL_PORT), '127.0.0.1', resolve)), { code: 'EADDRINUSE' });
    const source = require.resolve('../plugins/ChatSearch/recall-tool');
    delete require.cache[source];
    bridge = await require(source).open(sessions, lookup);
    assert.deepEqual(start('deepseek-flash').env, launch.env);
    assert.equal(await (await ask('recall?id=toolu_exact')).json(), exact);
    off();
    const offNative = register(() => ({ folder: nativeFolder, env: bridge.env(own) }));
    try {
      const commandLine = '"claude-code\\test\\claude.exe" --output-format stream-json --model deepseek-flash';
      const result = native.startProcess({ program: 'claude-code/test/claude.exe', commandLine, environment: [] });
      const args = [...result.commandLine.slice(commandLine.length).matchAll(/"([^"]*)"|(\S+)/g)].map(m => m[1] ?? m[2]);
      assert.deepEqual(args, ['--plugin-dir', agents, '--plugin-dir', nativeFolder]);
      for (const [name, value] of Object.entries(bridge.env(own))) assert(result.environment.includes(`${name}=${value}`));
    } finally { offNative(); }
    console.log('recalltooltest passed');
  } finally { off(); detach(); bridge?.close(); real?.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
