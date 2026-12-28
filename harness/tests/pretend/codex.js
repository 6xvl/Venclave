// Speaks like `codex app-server`, as far as the harness needs it. What it does depends on the message.
const fs = require('fs');
const say = m => process.stdout.write(JSON.stringify(m) + '\n');
const log = m => fs.appendFileSync(process.env.PRETEND_LOG, JSON.stringify(m) + '\n');
let n = 0, turn = '';
const waits = {};
const ask = (method, params) => new Promise(done => { waits[n] = done; say({ method, id: n++, params: { threadId: 't1', turnId: turn, ...params } }); });
const item = (when, i, threadId = 't1') => say({ method: 'item/' + when, params: { item: i, threadId, turnId: turn } });
const end = (status, error = null) => { say({ method: 'turn/completed', params: { threadId: 't1', turn: { id: turn, status, error } } }); };
const text = t => { say({ method: 'item/agentMessage/delta', params: { threadId: 't1', delta: t } }); item('completed', { type: 'agentMessage', id: 'm', text: t }); };

async function command(line) {
  const i = { type: 'commandExecution', id: 'c' + n, command: `"C:\\x\\powershell.exe" -Command '${line}'`, status: 'inProgress' };
  item('started', i);
  const { decision } = await ask('item/commandExecution/requestApproval', { itemId: i.id, command: i.command });
  const ok = decision === 'accept';
  item('completed', { ...i, status: ok ? 'completed' : 'declined', aggregatedOutput: ok ? 'ran ' + line : null, exitCode: ok ? 0 : null });
}
async function patch(where) {
  const changes = [{ path: where, kind: { type: 'add' }, diff: 'hi\n' }, { path: process.cwd() + '\\b.txt', kind: { type: 'update', move_path: null }, diff: '-x\n+y' }];
  const i = { type: 'fileChange', id: 'f' + n, changes, status: 'inProgress' };
  item('started', i);
  const { decision } = await ask('item/fileChange/requestApproval', { itemId: i.id });
  item('completed', { ...i, status: decision === 'accept' ? 'completed' : 'declined' });
}
async function play(t) {
  if (t.includes('fail')) return end('failed', { message: 'out of messages', additionalDetails: null });
  if (t.includes('wait')) return;
  if (t.includes('crash')) process.exit(3);
  say({ method: 'item/reasoning/summaryTextDelta', params: { threadId: 't1', delta: '**Plan**' } });
  item('completed', { type: 'reasoning', id: 'r', summary: ['**Plan**', 'look first'], content: [] });
  item('completed', { type: 'agentMessage', id: 'x', text: 'a helper speaks' }, 'other');
  if (t.includes('push')) await command('git push --force');
  if (t.includes('run')) await command('echo hi');
  if (t.includes('patch')) await patch(t.includes('far') ? 'C:\\w\\a.txt' : t.includes('hidden') ? '.git\\hooks\\pre-commit' : t.includes('sneaky') ? process.cwd() + '\\..\\a.txt' : 'new\\a.txt');
  if (t.includes('tool')) {
    const i = { type: 'dynamicToolCall', id: 'd', tool: 'add', arguments: { a: Number(t.match(/\d+/) || 2), b: 3 } };
    item('started', i);
    const r = await ask('item/tool/call', { callId: 'd', tool: 'add', arguments: i.arguments });
    item('completed', { ...i, ...r, status: 'completed' });
  }
  if (t.includes('server')) log({ server: await ask('mcpServer/elicitation/request', { serverName: 's', mode: 'form', message: 'sure?', requestedSchema: { type: 'object', properties: {} } }) });
  say({ method: 'thread/tokenUsage/updated', params: { threadId: 't1', tokenUsage: { last: { totalTokens: 50 }, modelContextWindow: 100 } } });
  text('done');
  end('completed');
}
require('readline').createInterface({ input: process.stdin }).on('line', l => {
  const m = JSON.parse(l);
  if (!m.method) return waits[m.id](m.result);
  if (m.method !== 'initialized') log(m);
  const p = m.params;
  const reply = result => say({ id: m.id, result });
  if (m.method === 'initialize') reply({});
  if (m.method === 'model/list') reply({ data: [{ model: 'gpt-x', displayName: 'GPT-X', supportedReasoningEfforts: ['low', 'medium', 'high'].map(reasoningEffort => ({ reasoningEffort })) }, { model: 'opus', displayName: 'Claude Opus', supportedReasoningEfforts: [] }] });
  if (m.method === 'thread/start') reply({ thread: { id: 't1' } });
  if (m.method === 'thread/resume') fs.existsSync(process.env.PRETEND_LOG + '.lost') ? say({ id: m.id, error: { code: 1, message: 'no rollout found for thread id t1' } }) : reply({ thread: { id: 't1' } });
  if (m.method === 'turn/start') { turn = 'u' + n++; reply({ turn: { id: turn } }); play(p.input.map(i => i.text || '').join(' ')); }
  if (m.method === 'turn/interrupt') { reply({}); end('interrupted'); }
}).on('close', () => process.exit(0));
