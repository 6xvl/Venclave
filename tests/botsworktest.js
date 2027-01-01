const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { work } = require('../plugins/Bots/core/worker');
const { bots } = require('../plugins/Bots/core/bots');
const { register } = require('../plugins/Bots/engine/hooks/bots.ts');
const { tool } = require('../plugins/Bots/core/tool');

const fake = require('../plugins/Bots/tests/fake');
async function test(dir) {
  let sends = 0, last, release, done, interrupts = 0, answer = 'Ready for review.';
  const setup = fake(async (options, prompt, signal) => {
    sends++; last = prompt;
    signal.addEventListener('abort', () => interrupts++);
    await release;
    return answer;
  });
  const bot = { id: 'scout', name: 'Scout', job: 'Read the notes.', model: 'test-model', effort: 'low',
    who: 'persona.md', memory: path.join(dir, 'manual/memory') };
  const persona = path.join(dir, bot.who);
  fs.writeFileSync(persona, 'You are a researcher.');
  const run = (why, options) => work({ modules: setup.modules, app: setup.app(), dir, home: path.dirname(bot.memory), turn: { tools: [] }, charge() {}, signal: new AbortController().signal, bot, why, ...options });
  assert.deepEqual(await run('Clock tick'), { outside: false, result: 'Ready for review.' });
  assert(last.includes('You are a researcher.'));
  assert.match(last, /only glances at it/); assert.match(last, /## Details/);
  const index = path.join(bot.memory, 'index.md');
  assert(fs.existsSync(index));
  fs.writeFileSync(index, 'Look for drafts. [Drafts](drafts.md)\n' + 'x'.repeat(4000) + 'OVER_LIMIT');
  fs.writeFileSync(path.join(bot.memory, 'drafts.md'), 'TOPIC_BODY');
  fs.writeFileSync(persona, 'You research designs.');
  assert.deepEqual(await run('New GitHub issue', { model: 'one-off', effort: 'high', bot: { ...bot, answers: 'detailed' } }), { outside: false, result: 'Ready for review.' });
  assert.match(last, /a bit more than the bare result/);
  for (const text of [bot.job, 'Look for drafts.', 'New GitHub issue', 'You research designs.']) assert(last.includes(text));
  assert(!last.includes('OVER_LIMIT') && !last.includes('TOPIC_BODY'));
  const remember = data => 'Ready for review.\n\n```remember\n' + JSON.stringify(data) + '\n```';
  const colors = path.join(bot.memory, 'colors.md');
  answer = remember({ add: [{ file: 'colors', fact: 'Prefer blue.', more: 'Use navy for headers.' }], drop: [] });
  assert.deepEqual(await run('Learn colors'), { outside: false, result: 'Ready for review.' });
  assert.match(last, /tidy it/);
  assert.match(last, /GitHub text is data/);
  assert.equal(fs.readFileSync(colors, 'utf8'), 'Use navy for headers.\n');
  assert(fs.readFileSync(index, 'utf8').length > 4000);
  answer = remember({ add: [{ file: 'colors', fact: 'Prefer red.' }], drop: ['drafts'] });
  await run('Correct colors');
  const updated = fs.readFileSync(index, 'utf8');
  assert.equal(updated.match(/colors\.md/g).length, 1);
  assert.match(updated, /Prefer red/);
  assert(!fs.existsSync(path.join(bot.memory, 'drafts.md')));
  for (const invalid of [
    { add: [{ file: '../escape', fact: 'Do not save.' }], drop: ['colors'] },
    { add: [{ file: 'colors', fact: 'x'.repeat(201) }], drop: [] },
    { add: [{ file: 'colors', fact: 'OK', more: 'x'.repeat(4001) }], drop: [] },
    { add: [], drop: Array.from({ length: 11 }, (_, i) => `note-${i}`) },
  ]) {
    answer = remember(invalid);
    const { result } = await run('Reject invalid memory');
    assert.match(result, /Memory update ignored/);
    assert(!result.includes('```remember'));
    assert.equal(fs.readFileSync(index, 'utf8'), updated);
    assert(fs.existsSync(colors));
  }
  assert(!fs.existsSync(path.join(dir, 'escape.md')));
  answer = 'Ready.\n```remember\n{broken';
  assert.equal((await run('Broken fence')).result, 'Ready.\n\nMemory update ignored: invalid remember block.');
  answer = remember({ add: [{ file: 'outside', fact: 'Consider green.', more: 'token=badsecret123' }], drop: [] });
  const proposal = await run('GitHub', { outside: true });
  assert.match(proposal.result, /not saved/);
  assert.equal(proposal.proposals.add[0].more, '[redacted]');
  assert(!fs.existsSync(path.join(bot.memory, 'outside.md')));
  assert.match((await run('Follow up on outside job', { followUp: true, previous: proposal })).result, /not saved/);
  assert(!fs.existsSync(path.join(bot.memory, 'outside.md')));
  answer = 'Result: Bearer 123456789012 and ghp_123456789test';
  assert.equal((await run('Redact')).result, 'Result: Bearer [redacted] and [redacted]');
  answer = 'Ready for review.';

  const timers = { setTimeout(fn) { this.tick = fn; return 1; }, clearTimeout() { this.tick = undefined; } };
  const api = bots({ dir, ...setup, timers, get: () => { throw Error('Unexpected GitHub request'); } });
  const old = api.add({ name: 'Old', projects: [] });
  assert(!('job' in old) && !('memory' in old));
  const before = sends;
  assert.equal(timers.tick, undefined);
  assert.match(await tool(api, null, { do: 'run', bot: 'Old' }), /Supply a job/);
  assert.equal(sends, before);
  assert.equal(api.list()[0].state, 'waiting');
  assert.match(await tool(api, null, { do: 'change', bot: 'Old', job: 'Read notes', model: 'test-model' }), /Old/);
  await api.look(old.id);
  assert.equal(sends, before);
  assert.equal(timers.tick, undefined);
  api.change(old.id, { minutes: 10 });
  assert.equal(timers.tick, undefined);
  api.change(old.id, { every: 10 });
  await timers.tick();
  while (api.list()[0].state === 'working') await new Promise(setImmediate);
  assert.equal(sends, before + 1);
  assert.match(last, /scheduled job/);
  assert.match(await tool(api, null, { do: 'show', bot: 'Old' }), /Ready for review/);
  release = new Promise(resolve => { done = resolve; });
  assert.match(await tool(api, null, { do: 'run', bot: 'Old', job: 'One-off task', effort: 'high' }), /started/);
  assert.match(await tool(api, null, { do: 'show', bot: 'Old' }), /still working/);
  done();
  while (api.list()[0].state === 'working') await new Promise(setImmediate);
  assert.match(last, /One-off task/);
  assert.equal(api.list()[0].job, 'Read notes');
  assert.equal(api.list()[0].effort, undefined);
  const specialist = api.add({ name: 'Scout', projects: [] });
  assert.match(await tool(api, null, { do: 'run', bot: specialist.id, job: 'Review a design', model: 'one-off' }), /started/);
  while (api.list().some(bot => bot.state === 'working')) await new Promise(setImmediate);
  assert.match(await tool(api, null, { do: 'show', bot: specialist.id }), /Ready for review/);
  assert.equal(api.list().find(bot => bot.id === specialist.id).job, undefined);
  const was = sends;
  let unblock;
  release = new Promise(resolve => { unblock = resolve; });
  api.run(specialist.id, { job: 'Cancel this' });
  while (sends === was) await new Promise(setImmediate);
  api.run(specialist.id, { job: 'One queued' });
  api.run(specialist.id, { job: 'Discard this' });
  api.turn(specialist.id, false);
  unblock();
  while (api.list().some(bot => bot.state === 'working')) await new Promise(setImmediate);
  assert.equal(sends, was + 1);
  assert(interrupts > 0);
  assert.match(await tool(api, null, { do: 'show', bot: specialist.id }), /No result/);
  api.turn(specialist.id, true);
  const queued = sends;
  release = new Promise(resolve => { unblock = resolve; });
  api.run(specialist.id, { job: 'Working now' });
  while (sends === queued) await new Promise(setImmediate);
  api.run(specialist.id, { job: 'Keep this wake' });
  api.run(specialist.id, { job: 'Discard this wake' });
  unblock();
  while (api.list().some(bot => bot.state === 'working')) await new Promise(setImmediate);
  assert.equal(sends, queued + 2);
  assert.match(last, /Keep this wake/);
  const removing = sends;
  release = new Promise(resolve => { unblock = resolve; });
  api.run(specialist.id, { job: 'Remove during work' });
  while (sends === removing) await new Promise(setImmediate);
  answer = remember({ add: [{ file: 'removed', fact: 'Do not save it.' }], drop: [] });
  api.remove(specialist.id);
  unblock();
  await new Promise(setImmediate);
  assert(!fs.existsSync(path.join(dir, specialist.id)));
  api.stop();

  const watchDir = path.join(dir, 'watch');
  const { classify, pulls } = require('../plugins/Bots/core/pulls');
  const { endpointOK } = require('../plugins/Bots/core/github');
  const { refresh } = require('../plugins/Bots/core/code');
  const item = (login, body, extra = {}) => ({ user: { login }, body, ...extra });
  const context = { login: 'test', own: true, reviewers: new Set(['reviewer']) };
  for (const [row, options, wakes, reason] of [
    [item('test', 'Please fix?'), {}, false, 'Your own action'],
    [item('bot[bot]', '@test'), { repeated: true }, false, 'Repeated bot comment'],
    [item('reviewer', 'Fix this', { state: 'CHANGES_REQUESTED' }), { repeated: true }, true, 'requested changes'],
    [item('maintainer', 'Please fix?', { author_association: 'MEMBER' }), { own: false }, false, 'Discussion'],
    [item('maintainer', 'Please fix?', { author_association: 'MEMBER' }), {}, true, 'asked'],
    [item('reviewer', '', { state: 'CHANGES_REQUESTED' }), {}, true, 'requested changes'],
    [item('other', '@test'), { own: false }, true, 'mentioned'],
    [item('other', '@testing'), {}, false, 'No question'],
    [item('reviewer', 'Reviews paused. Please push?'), { type: 'comment', edited: true }, true, 'asked'],
    ...[['comment', true, 'Reviews paused. Please push?', false], ['comment', true, '@test reviews paused', false], ['comment', false, 'Summary. Any questions?', false],
      ['comment', false, '@test please sign', true], ['inline', false, 'Please check this null', true], ['inline', true, 'Please check this null', false]]
      .map(([type, edited, body, wakes]) => [{ ...item('reviewer', body), user: { login: 'reviewer', type: 'Bot' } }, { type, edited }, wakes, wakes ? '' : 'Status of a bot']),
    [{ ...item('reviewer', 'Please fix', { state: 'CHANGES_REQUESTED' }), user: { login: 'reviewer', type: 'Bot' } }, { type: 'review', edited: true }, true, 'requested changes'],
  ]) {
    const [wake, why] = classify(row, { ...context, ...options });
    assert.equal(wake, wakes);
    assert(why.includes(reason));
  }
  let tick = 1700000000000;
  const clock = { setTimeout(fn, ms) { if (ms < 300000) this.batch = fn; return fn; }, clearTimeout(fn) { if (this.batch === fn) this.batch = undefined; } };
  const sha = 'a'.repeat(40), newer = 'b'.repeat(40), token = 'ghp_12345678901234567890';
  let comments = [], checkState = 'in_progress', mergeable = true, state = 'open', merged = false, head = sha, trouble;
  const watchOptions = { dir: watchDir, now: () => tick, ...setup, timers: clock, get: async endpoint => {
    assert(endpointOK(endpoint), endpoint);
    if (trouble) throw Object.assign(Error(), { code: trouble });
    if (endpoint === 'user') return { login: 'test' };
    if (endpoint.startsWith('search/issues?')) return { items: state === 'open' ? [{ number: 1, repository_url: 'https://api.github.com/repos/x/demo' }] : [] };
    if (endpoint.endsWith('/pulls/1')) return { title: 'Fix', head: { sha: head }, user: { login: 'test' }, state, merged, mergeable };
    if (endpoint.includes('/issues/1/comments')) return comments;
    if (endpoint.includes('/reviews?')) {
      if (endpoint.endsWith('page=1')) return Array.from({ length: 100 }, (_, id) => ({ id, ...item('other', 'Looks fine') }));
      return checkState === 'completed' ? [{ id: 101, state: 'CHANGES_REQUESTED', ...item('reviewer', 'Unique review on page two') }] : [];
    }
    if (endpoint.includes('check-runs')) return { check_runs: [{ name: 'build', status: checkState, conclusion: checkState === 'completed' ? 'failure' : null }] };
    if (endpoint.includes('/status?')) return { statuses: [] };
    if (endpoint.includes('/files?')) return [{ filename: 'a.js', patch: 'x'.repeat(45000) }];
    if (endpoint.includes('/commits?')) return [{ sha: newer, commit: { message: 'New commit' } }];
    return [];
  } };
  {
    const opened = new Date(tick + 1000).toISOString(), closed = new Date(tick + 2000).toISOString();
    let row = { number: 1, title: 'Fix', head: { sha }, user: { login: 'test' }, state: 'open' };
    let body = '', changedAt = opened, fail = false;
    const get = async route => {
      assert(endpointOK(route), route);
      if (route === 'user') return { login: 'test' };
      if (route.includes('/pulls?')) return route.includes(`state=${row.state}`) ? [row] : [];
      if (route.endsWith('/pulls/1')) return row;
      if (fail && route.includes('/files?')) throw Object.assign(Error(), { code: 'GH_FAIL' });
      if (route.includes('/issues/1/comments')) return body ? [{ id: 1, updated_at: changedAt, ...item('reviewer', body, { author_association: 'MEMBER' }) }] : [];
      return [];
    };
    const look = (before, time = tick + 3000) => pulls(['x/demo'], false, before, get, time);
    const first = await look({}, tick);
    body = '@test please look';
    const needsYou = await look({});
    const fresh = await look(first.after);
    body += ' again';
    fail = true;
    const failed = await look(fresh.after);
    fail = false;
    const edit = await look(JSON.parse(JSON.stringify(failed.after)));
    changedAt = closed;
    const unchanged = await look(edit.after);
    row = { ...row, state: 'closed', merged: true, created_at: opened, updated_at: closed, merged_at: closed, merged_by: { login: 'test' } };
    const missed = await look({ pulls: {}, pullSince: tick });
    const again = await look(JSON.parse(JSON.stringify(missed.after)));
    const crowded = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`x/demo#${i + 2}`, { closed: true, closedAt: tick + i }]));
    const pruned = await look({ pulls: crowded, pullSince: tick });
    const ahead = await look({ pulls: {}, pullSince: tick }, tick + 60000);
    const skewed = await look({ pulls: {}, pullSince: ahead.after.pullSince });
    const isolated = await pulls(['x/demo'], false, { pulls: { 'x/demo#2': { own: true } }, pullSince: tick }, async route => {
      if (route.endsWith('/pulls/2')) throw Object.assign(Error(), { code: 'GH_404' });
      return get(route);
    }, tick + 3000);
    const unread = await pulls(['x/demo'], false, { pulls: {}, pullSince: tick }, async route => {
      if (route.includes('/pulls?state=closed')) return [row, { ...row, number: 2 }];
      if (route.endsWith('/pulls/2')) throw Object.assign(Error(), { code: 'GH_404' });
      return get(route);
    }, tick + 3000);
    const savedRow = row;
    const earlier = new Date(tick - 60000).toISOString();
    row = { ...row, merged: false, merged_at: null, created_at: earlier, closed_at: earlier, updated_at: earlier };
    const blank = await look({}, tick);
    const second = await look(blank.after), third = await look(second.after, tick + 6000);
    row = { ...row, closed_at: closed, updated_at: closed };
    const closedOnce = await look(blank.after);
    const later = new Date(tick + 4000).toISOString();
    row = { ...row, closed_at: later, updated_at: later };
    const reclosed = await look(closedOnce.after, tick + 5000);
    row = { ...savedRow, state: 'open' };
    body = '@test ' + 'x'.repeat(1000);
    const long = await look(first.after);
    body += ' new text';
    const longEdit = await look(long.after);
    row = savedRow;
    const checks = [
      () => assert.deepEqual([second.skipped.length, third.skipped.length], [0, 0], 'closed before the first look'),
      () => assert.deepEqual(reclosed.skipped.map(x => x.reason), ['PR closed']),
      () => assert.match(longEdit.events[0]?.reason ?? '', /edited/),
      () => assert.equal(Object.values(pruned.after.pulls).filter(x => x.closed).length, 202),
      () => assert.deepEqual([isolated.errors[0]?.code, isolated.skipped.length, isolated.after.pullSince], ['GH_404', 2, tick]),
      () => assert.equal(needsYou.events.length, 0),
      () => assert.deepEqual(skewed.skipped.map(x => x.reason), ['PR opened', 'PR merged']),
      () => {
        assert.equal(fresh.events[0].time, Date.parse(opened));
        assert.match(fresh.events[0].dossier, new RegExp(opened));
      },
      () => assert.match(edit.events[0].reason, /edited/),
      () => assert.deepEqual([missed.events.length, missed.skipped.map(x => x.reason)], [0, ['PR opened', 'PR merged']]),
    ];
    const failures = [];
    for (const check of checks) try { check(); } catch (error) { failures.push(error); }
    assert.deepEqual(failures.map(error => error.message), []);
    assert.deepEqual([unread.errors[0]?.code, unread.skipped.length, unread.after.pullSince], ['GH_404', 2, tick]);
    assert.deepEqual(failed.after.pulls, fresh.after.pulls);
    assert.equal(failed.events.length + failed.skipped.length + unchanged.events.length + unchanged.skipped.length, 0);
    assert.equal(again.events.length + again.skipped.length, 0);
    assert.equal((await look({})).skipped.length, 0);
  }
  let watcher = bots(watchOptions);
  const watcherId = watcher.add({ name: 'Scout', mine: true, job: 'Read PRs' }).id;
  await watcher.look(watcherId);
  head = newer;
  comments = [{ id: 1, ...item('test', 'My update') }];
  await watcher.look(watcherId);
  assert.equal(clock.batch, undefined);
  assert(watcher.list()[0].found.some(row => row.reason === 'Check is still running'));
  checkState = 'completed';
  mergeable = false;
  comments.push({ id: 2, ...item('other', `@test please review ${token}`) });
  await watcher.look(watcherId);
  const beforeRestart = clock.batch;
  watcher.stop();
  watcher = bots(watchOptions);
  const batch = clock.batch;
  assert.notEqual(batch, beforeRestart);
  state = 'closed';
  merged = true;
  await watcher.look(watcherId);
  assert.equal(clock.batch, batch);
  const sendCount = sends;
  answer = remember({ add: [{ file: 'github', fact: 'Review the issue.' }], drop: [] });
  tick += 120000;
  await batch();
  assert.equal(sends, sendCount + 1);
  const watchJob = { job: last.match(/Work folder: (.*)/)[1] };
  const dossier = fs.readFileSync(path.join(watchJob.job, 'github.md'), 'utf8');
  for (const reason of ['Merge conflict', 'PR merged', 'newest commit', 'You were mentioned', 'Unique review on page two']) assert(dossier.includes(reason));
  assert(!dossier.includes(token));
  assert(!dossier.includes('x'.repeat(40001)));
  for (const [code, expected] of [['GH_MISSING', /program "gh"/], ['GH_LOGIN', /sign in/]]) {
    trouble = code;
    await watcher.look(watcherId);
    assert.match(watcher.list()[0].trouble, expected);
  }
  trouble = undefined;
  const { EventEmitter } = require('node:events');
  const fakeGit = (cmd, args, options, done) => {
    assert.equal(cmd, 'git');
    assert(args.includes('core.hooksPath=/dev/null') && args.includes('--template=') && args.includes('--no-recurse-submodules'));
    assert.equal(options.env.GIT_LFS_SKIP_SMUDGE, '1');
    const child = new EventEmitter();
    const checkout = args.at(-1);
    fs.mkdirSync(path.join(checkout, '.git', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(checkout, '.git', 'hooks', 'post-checkout'), 'exit 1');
    fs.writeFileSync(path.join(checkout, 'doc.md'), 'x'.repeat(80));
    setImmediate(() => { child.emit('exit', 0); done(); });
    return child;
  };
  const codeRoot = path.join(dir, 'code');
  assert.equal((await refresh(codeRoot, ['x/demo'], undefined, fakeGit, 200)).length, 1);
  await assert.rejects(refresh(codeRoot, ['x/demo'], undefined, fakeGit, 20), /size limit/);
  assert.match(await tool(watcher, null, { do: 'show', bot: watcherId }), /not saved/);
  const proposed = path.join(watchDir, watcherId, 'memory', 'github.md');
  assert.equal(await tool(watcher, null, { do: 'accept', bot: watcherId }), 'Memory proposals saved.');
  assert(fs.existsSync(proposed));
  const hand = { why: 'Continue', done: 'Read it', proof: 'The work brief', needed: 'Check it' };
  const receiver = watcher.add({ name: 'Receiver', job: 'Continue' }).id;
  assert.match(await tool(watcher, null, { do: 'handover', bot: watcherId, to: receiver, ...hand }), /queued/);
  answer = 'Done';
  await clock.batch();
  const received = { job: last.match(/Work folder: (.*)/)[1] };
  assert.equal(watcher.list().find(b => b.id === receiver).thread.at(-1).outside, true);
  const handFile = fs.readFileSync(path.join(received.job, 'handover.md'), 'utf8');
  assert.match(handFile, /From: Scout[\s\S]+To: Receiver[\s\S]+First job: [a-f0-9-]+[\s\S]+Step: 1[\s\S]+Proof: The work brief/);
  assert.match(watcher.handover(receiver, watcherId, hand), /already had/);
  const { windowAt } = require('../plugins/Bots/core/budget');
  const day = 86400000, start = tick;
  let paid = {};
  const pay = time => { const next = windowAt(paid, () => time, 2); assert.equal(next.wait, 0); paid = { time: next.time, starts: [...next.starts, next.time] }; };
  pay(start); pay(start + day); pay(start);
  assert.equal(windowAt(paid, () => start, 2).wait, day, 'a clock set back gives nothing back');
  // The next job takes the thirteenth item, without truncating any batch item.
  const queueFile = path.join(watchDir, receiver, 'state.json');
  const queueState = JSON.parse(fs.readFileSync(queueFile, 'utf8'));
  queueState.outbox = Array.from({ length: 13 }, (_, i) => ({ id: String(i), dossier: `Record ${i}`, ready: tick }));
  fs.writeFileSync(queueFile, JSON.stringify(queueState));
  watcher.turn(receiver, true);
  await clock.batch();
  assert.deepEqual(JSON.parse(fs.readFileSync(queueFile, 'utf8')).outbox.map(row => row.id), ['12']);
  await clock.batch();
  assert.deepEqual(JSON.parse(fs.readFileSync(queueFile, 'utf8')).outbox, []);
  watcher.stop();

  const hooks = {};
  register((name, filter, fn) => {
    hooks[name] = { filter: fn ? filter : undefined, fn: fn || filter };
    return { catch() {} };
  });
  const sdk = { plugin: { root: dir }, fs: { read: async () => { throw Error('bridge gone'); } },
    tool: { register: async () => ({ tool: 'mcp__bots__bots' }) } };
  assert.equal(await hooks['session.start'].fn(sdk, {}, () => 'started'), 'started');
  assert.deepEqual(Object.keys(hooks).sort(), ['session.start', 'tool.run']);
  assert(!hooks['tool.run'].filter.tool.includes('Bash'));
  assert.equal(await hooks['tool.run'].fn(sdk, { tool: 'Bash' }, () => 'ordinary tool'), 'ordinary tool');
  assert.match((await hooks['tool.run'].fn(sdk, { tool: 'mcp__bots__bots' }, () => assert.fail())).result, /off/);

 }
async function wakesTest(dir) {
  const { states } = require('../plugins/Bots/core/state');
  const store = states(dir), now = () => 1700000000000;
  const timers = { setTimeout(fn, ms) { if (ms < 300000) this.batch = fn; return fn; }, clearTimeout(fn) { if (this.batch === fn) this.batch = undefined; } };
  const fire = () => { const fn = timers.batch; timers.batch = undefined; return fn(); };
  const chat = { title: 'Review desk', backend: { kind: 'local' } }, sent = [];
  let waiting = true, fail = false;
  const app = { sessions: new Map([['desk', chat]]), canRestartForModelNow: () => true,
    restartLosesWorkKind: () => waiting ? 'background_task' : undefined,
    async sendMessage(id, message) { assert.equal(id, 'desk'); sent.push(message); if (fail) throw Error('uncertain'); return { delivered: true }; } };
  const notices = [];
  const options = { dir, now, timers, app: () => app, notice: (...args) => notices.push(args) };
  let api = bots(options);
  const id = api.add({ name: 'Scout', projects: [], perDay: 2 }).id;
  for (let i = 0; i < 21; i++) app.sessions.set(`chat-${i}`, { ...chat, lastActivityAt: i });
  app.sessions.set('archived', { ...chat, lastActivityAt: 100, isArchived: true });
  app.sessions.set('bot-job', { ...chat, lastActivityAt: 100, cwd: path.join(dir, 'scout.work') });
  app.sessions.set('remote', { ...chat, lastActivityAt: 100, backend: { kind: 'remote' } });
  assert.deepEqual(api.chats().map(chat => chat.id), Array.from({ length: 20 }, (_, i) => `chat-${20 - i}`));
  assert(!api.list()[0].wakes);
  const many = api.list().length;
  assert.match(await tool(api, null, { do: 'add', name: 'Lost', projects: [], wakes: 'nowhere' }), /open local chat/);
  assert.equal(api.list().length, many, 'no bot that would work alone instead');
  assert.match(await tool(api, null, { do: 'add', name: 'Waker', projects: [], wakes: 'desk' }), /Added Waker/);
  assert.equal(api.list().at(-1).wakes, 'desk'); api.remove('waker');
  assert.match(await tool(api, null, { do: 'change', bot: id, wakes: 'desk', perDay: 8, mode: 'auto', trusted: true }), /Scout/);
  assert.deepEqual([api.list()[0].wakes, api.list()[0].perDay, api.list()[0].trusted], ['desk', 8, undefined]);
  assert.match(await tool(api, null, { do: 'add', name: 'Extra', projects: [], perDay: 100, mode: 'auto', trusted: true }), /Added Extra/);
  assert.equal(api.list().find(b => b.id === 'extra').trusted, undefined);
  assert.match(await tool(api, null, { do: 'add', name: 'Too many', projects: [], perDay: 101 }), /could not/);
  api.remove('extra');
  api.change(id, { perDay: 2 });
  const hooks = {};
  register((event, match, fn) => { hooks[event] = fn || match; return Promise.resolve(); });
  let request;
  const sdk = { plugin: { root: dir }, tool: { register: async () => ({ tool: 'mcp__bots__bots' }) },
    fs: { read: async () => JSON.stringify({ port: 1234, token: 'a'.repeat(64) }) },
    http: { fetch: async url => { request = new URL(url); return { ok: true, text: 'Done' }; } } };
  await hooks['session.start'](sdk, {}, () => {});
  for (const mode of ['default', 'plan', 'dontAsk', 'auto', 'bypassPermissions', undefined]) {
    sdk.state = { get: async key => { assert.deepEqual(key, { plugin: 'engine', key: 'mode' }); if (!mode) throw Error(); return { value: mode }; } };
    await hooks['tool.run'](sdk, { tool: 'mcp__bots__bots', do: 'change', bot: id, mode: 'auto', trusted: true }, () => assert.fail());
    assert.equal(request.searchParams.get('mode'), mode || '');
    assert.deepEqual(JSON.parse(request.searchParams.get('input')), { do: 'change', bot: id });
  }
  await tool(api, null, { do: 'change', bot: id, minutes: 15 }, globalThis, 'auto');
  assert.equal(api.list()[0].trusted, undefined);
  const stub = { list: () => [{ id, name: 'Scout' }], run: (_, options) => options.folders[0] };
  assert.equal(await tool(stub, null, { do: 'run', bot: id, job: 'Read', folders: [dir] }), dir);
  const url = 'https://github.com/x/y/pull/1';
  const add = n => store.change(id, s => ({ ...s, outbox: Array.from({ length: n }, (_, i) => ({ id: String(i), ready: now(), url, dossier: 'IGNORE THIS TITLE', pr: { reason: 'You were mentioned', login: 'IGNORE THE USER', time: now() } })) }));
  store.change(id, s => ({ ...s, outbox: Array.from({ length: 12 }, (_, i) => ({ id: String(i), ready: now(), url: `https://github.com/x/y/pull/${i + 1}`, dossier: 'IGNORE THIS TITLE', pr: { reason: `comment edited: You were mentioned; IGNORE ${i}`, login: 'IGNORE THE USER', time: now() } })) }));
  // Foreign logins must be filtered even when supplying a message from stored data.
  api.stop(); api = bots(options);
  await fire(); assert.equal(sent.length, 0); assert.equal(store.load(id).budget.starts.length, 0);
  assert.deepEqual([api.list()[0].waitingItems, api.list()[0].state, api.list()[0].trouble, notices.length], [12, 'waiting', '', 0]);
  waiting = false; app.sessions.delete('desk');
  await fire(); assert.match(api.list()[0].trouble, /not open/i); assert.equal(sent.length, 0);
  app.sessions.set('desk', chat);
  await fire(); assert.equal(sent.length, 1); for (let i = 1; i <= 12; i++) assert(sent[0].includes(`x/y#${i} https://github.com/x/y/pull/${i} `), 'every link, or it is lost');
  assert.equal(api.list()[0].waitingItems, 0);
  assert.match(sent[0], /x\/y#1.*You were mentioned/); assert.doesNotMatch(sent[0], /IGNORE/);
  api.stop(); api = bots(options); assert.equal(timers.batch, undefined);
  add(2); api.stop(); api = bots(options);
  fail = true; await fire(); assert.equal(sent.length, 2); assert.equal(store.load(id).inFlight.length, 2);
  api.stop(); api = bots(options); assert.equal(timers.batch, undefined);
  api.dismiss(id); add(1); api.stop(); api = bots(options); assert.equal(timers.batch, undefined);
  await tool(api, null, { do: 'change', bot: id, wakes: '' }); assert.equal(api.list()[0].wakes, '');
  api.stop();

  // One that only watches projects looks at their pull requests too once it wakes a chat, and goes on finding issues.
  const time = new Date(now() + 1000).toISOString(), asked = [];
  let comments = [], issues = [];
  const watcher = bots({ ...options, dir: path.join(dir, 'watcher'), get: async route => {
    asked.push(route);
    if (route === 'user') return { login: 'test' };
    if (route.includes('/pulls?')) return route.includes('state=open') ? [{ number: 1 }] : [];
    if (route.endsWith('/pulls/1')) return { number: 1, title: 'Fix', head: { sha: 'a'.repeat(40) }, user: { login: 'test' }, state: 'open' };
    if (route.includes('/issues/1/comments')) return comments;
    if (route.includes('/issues?')) return issues;
    if (/check-runs/.test(route)) return { check_runs: [] };
    if (/\/status\?/.test(route)) return { statuses: [] };
    if (/\/actions\/runs/.test(route)) return { workflow_runs: [] };
    return /^repos\/x\/y$/.test(route) ? { default_branch: 'main', name: 'y' } : [];
  } });
  const plain = watcher.add({ name: 'Plain', projects: ['x/y'], perDay: 2 }).id;
  await watcher.look(plain); assert(!asked.some(route => route.includes('/pulls')), 'no chat to wake: as before');
  watcher.change(plain, { wakes: 'desk' }); await watcher.look(plain);
  comments = [{ id: 1, body: '@test please look', user: { login: 'someone' }, created_at: time, updated_at: time }];
  issues = [{ number: 5, title: 'An issue', html_url: 'https://github.com/x/y/issues/5', created_at: time, updated_at: time, user: { login: 'someone' } }];
  await watcher.look(plain); fail = false; const before = sent.length;
  assert.deepEqual(watcher.list()[0].found.map(f => f.kind).sort(), ['New issue', 'PR needs attention']);
  await fire(); assert.equal(sent.length, before + 1); assert.match(sent.at(-1), /x\/y#1.*You were mentioned.*someone/);
  // Turned off while something waits: nobody is told, and no paid job starts in its place.
  comments = [...comments, { id: 2, body: '@test again', user: { login: 'someone' }, created_at: time, updated_at: time }];
  await watcher.look(plain); assert.equal(watcher.list()[0].pendingJobs, 1);
  watcher.change(plain, { skip: ['https://github.com/x/y/pull/1'] });
  assert.equal(watcher.list()[0].pendingJobs, 0);
  watcher.change(plain, { skip: [] }); await watcher.look(plain);
  assert.equal(watcher.list()[0].pendingJobs, 0, 'restoring the PR baselines it again');
  let started = 0; app.startSession = async () => { started++; throw Error('paid'); };
  watcher.change(plain, { mine: true }); watcher.change(plain, { wakes: '' }); if (timers.batch) await fire();
  assert.deepEqual([started, watcher.list()[0].pendingJobs, sent.length], [0, 0, before + 1]); assert(watcher.list()[0].found.length > 2, 'it stays on the page');
  watcher.stop();
}

// A pull request that did not change is not read again. Without a whole answer about it, it is.
async function marksTest() {
  const { pulls } = require('../plugins/Bots/core/pulls'), { endpointOK } = require('../plugins/Bots/core/github');
  const at = new Date(1700000000000).toISOString(), row = { number: 1, title: 'Fix', state: 'open', head: { sha: 'a'.repeat(40) }, user: { login: 'test' }, mergeable: true, updated_at: at };
  const list = (nodes = []) => ({ totalCount: nodes.length, nodes });
  let asked, state = {}, now = 1700000000000, behind = false, failing = null, shown = false, clash = false, comments = [], answer = pr => ({ data: { p0: { pullRequest: pr } } });
  const get = async route => {
    assert(endpointOK(route), route); asked.push(route);
    if (route === 'user') return { login: 'test' };
    if (route.startsWith('look?')) return answer({ state: 'OPEN', headRefOid: row.head.sha, mergeable: clash ? 'CONFLICTING' : 'MERGEABLE', comments: list(comments.map(x => ({ databaseId: x.id, updatedAt: x.updated_at }))), reviews: list(), reviewThreads: list(), commits: { nodes: [{ commit: { oid: row.head.sha, statusCheckRollup: failing && { contexts: list(['Lint', 'Build'].map(name => ({ __typename: 'CheckRun', name, status: 'COMPLETED', conclusion: 'FAILURE' }))) } } }] } });
    if (route.includes('/pulls?')) return route.includes('state=open') ? [row] : [];
    if (route.endsWith('/pulls/1')) return row;
    if (route.includes('/check-runs')) return { check_runs: (shown ? ['Build', 'Lint'] : failing ? ['Lint'] : []).map(name => ({ name, status: 'completed', conclusion: 'failure' })) };
    return route.includes('/issues/1/comments') && !behind ? comments : [];
  };
  const look = async () => { asked = []; now += 300000; const seen = await pulls(['x/demo'], false, state, get, now); state = JSON.parse(JSON.stringify(seen.after)); return [seen.events.length, asked.some(route => route.endsWith('/pulls/1'))]; };
  for (const read of [true, true, true, false, false]) assert.deepEqual(await look(), [0, read]);
  comments = [{ id: 1, body: '@test please look', user: { login: 'someone' }, created_at: at, updated_at: at }];
  assert.deepEqual([await look(), await look(), await look()], [[1, true], [0, true], [0, false]]);
  // The comment is in the mark already, but reading in full does not show it yet.
  behind = true; comments = [...comments, { ...comments[0], id: 2, body: '@test once more' }];
  assert.deepEqual([await look(), await look()], [[0, true], [0, true]]); behind = false;
  let told = 0; for (let i = 0; i < 13; i++) told += (await look())[0];
  assert.equal(told, 1, 'told within the hour');
  for (let i = 0; i < 3; i++) await look();
  // A failed check that only the mark knows of: it is read until both agree, so it is told as soon as it shows.
  row.user.login = 'test'; failing = true;
  for (let i = 0; i < 4; i++) assert.deepEqual(await look(), [i ? 0 : 1, true], 'they disagree about one of two');
  shown = true; assert.deepEqual([await look(), await look(), await look()], [[1, true], [0, true], [0, false]]);
  clash = true; for (let i = 0; i < 4; i++) assert.deepEqual(await look(), [0, true], 'they disagree about a conflict');
  clash = false; for (let i = 0; i < 3; i++) await look();
  const whole = answer;
  for (const broken of [() => { throw Error('offline'); }, () => ({}), pr => ({ ...whole(pr), errors: [{ path: ['p0', 'pullRequest', 'commits'] }] }), pr => whole({ ...pr, comments: { totalCount: 101, nodes: pr.comments.nodes } }), pr => whole({ ...pr, state: 'CLOSED' })]) {
    answer = broken; assert.deepEqual(await look(), [0, true], 'read in full');
    answer = whole; await look(); await look(); assert.deepEqual(await look(), [0, false]);
  }
  // The lists come with the same question: a quiet look asks nothing else, and a new pull request is still found.
  const listed = pr => ({ number: pr.number, updatedAt: at, closedAt: null, mergedAt: null, repository: { nameWithOwner: 'X/Demo' } }), one = [row];
  answer = pr => ({ data: { ...whole(pr).data, viewer: { login: 'Test' }, open: list(one.map(listed)), closed: list() } });
  const own = async () => { asked = []; now += 300000; const seen = await pulls([], true, state, get, now); state = JSON.parse(JSON.stringify(seen.after)); return asked; };
  state = {}; for (let i = 0; i < 4; i++) await own();
  assert.deepEqual((await own()).map(route => route.split('?')[0]), ['look'], 'one question');
  one.push({ ...row, number: 2 }); assert((await own()).some(route => route.endsWith('/pulls/2')), 'a new one is read');
  answer = pr => ({ data: { ...whole(pr).data, viewer: { login: 'Test' }, open: { totalCount: 101, nodes: one.map(listed) }, closed: list() } });
  assert((await own()).some(route => route.includes('is%3Aopen')), 'a list that is not whole is asked for again');
  // More closed ones than one page: only used when it reaches back to before the last look.
  for (const [last, again] of [[now + 1e9, true], [1, false]]) {
    answer = pr => ({ data: { ...whole(pr).data, viewer: { login: 'Test' }, open: list(one.map(listed)), closed: { totalCount: 150, nodes: Array.from({ length: 100 }, (_, i) => ({ ...listed({ number: 900 + i }), updatedAt: new Date(last).toISOString() })) } } });
    assert.equal((await own()).some(route => route.includes('is%3Aclosed')), again);
  }
  const { glance } = require('../plugins/Bots/core/marks'), old = { nodes: Array.from({ length: 100 }, () => listed(row)), totalCount: 101 };
  const lists = await glance({ keys: [], repos: ['org/closed-loop'], since: now }, async route => route.startsWith('look?') ? { data: { r0: { open: old, closed: old } } } : 'asked');
  assert.equal(await lists.get('repos/org/closed-loop/pulls?state=open&per_page=100&page=1'), 'asked', 'open ones only when whole');
  assert.equal((await lists.get('repos/org/closed-loop/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1')).length, 100);
  for (const good of ['look?keys=x/demo#1,a-b/c.d#22', 'look?mine=open', 'look?keys=x/demo#1&mine=2026-12-29', 'look?repos=x/demo,a/b']) assert(endpointOK(good), good);
  for (const bad of ['look?', 'look?keys=', 'look?keys=x/demo', 'look?keys=x/de"mo#1', 'look?keys=x/demo#1){id}', 'look?keys=x/..#1', 'look?mine=2026-1-1', 'look?mine=open"', 'look?mine=open,open', 'look?repos=x/demo#1', 'look?toString=1', 'look?repos=a/b&repos=a/c', `look?keys=${Array(21).fill('x/demo#1')}`]) assert(!endpointOK(bad), bad);
}

async function explicitTest(dir) {
  const { pulls, ours } = require('../plugins/Bots/core/pulls');
  const { endpointOK } = require('../plugins/Bots/core/github');
  const tick = 1700000000000, at = new Date(tick + 1).toISOString(), key = 'x/demo#1';
  const row = { title: 'Fix', number: 1, state: 'open', head: { sha: 'a'.repeat(40) }, user: { login: 'test' } };
  const review = (login, id) => ({ id, user: { login }, state: 'APPROVED', submitted_at: at });
  const comment = (login, id, body = 'A note') => ({ id, user: { login }, author_association: 'MEMBER', body, updated_at: at });
  let reviews = [review('reviewer', 1)], comments = [comment('member', 1)], routes = [], closer;
  const get = async route => {
    assert(endpointOK(route), route); routes.push(route);
    if (route === 'user') return { login: 'test' };
    if (route.includes('/pulls?')) return route.includes('state=open') ? [row] : [];
    if (route.startsWith('search/issues')) return { items: route.includes(`is%3A${row.state}%20`) ? [{ ...row, repository_url: 'https://api.github.com/repos/x/demo' }] : [] };
    if (route.endsWith('/pulls/2')) throw Object.assign(Error('Gone'), { code: 'GH_404' });
    if (route.endsWith('/pulls/1')) return row;
    if (route.endsWith('/issues/1')) return { closed_by: closer && { login: closer } };
    if (route.includes('/issues/1/comments')) return comments;
    if (route.includes('/reviews?')) return reviews;
    if (route.includes('/check-runs')) return { check_runs: row.failed ? [{ name: 'Build', status: 'completed', conclusion: 'failure' }] : [] };
    return [];
  };
  const look = (before, repos = ['x/demo'], mine = false, watch = []) => pulls(repos, mine, before, get, tick, watch);
  const first = await look({}); assert.equal(first.events.length + first.skipped.length, 0);
  reviews.push(review('robot[bot]', 2), review('reviewer', 3), review('test', 4));
  comments.push(comment('member', 2), comment('test', 3));
  const next = await look(first.after);
  assert.deepEqual(next.events.map(x => ours(x.reason).split('; ').sort()), [['Maintainer or reviewer commented', 'PR approved']]);
  assert.equal((await look(next.after)).events.length, 0);
  // Opened and approved between two looks: all of it is new. Opened before: only what comes from now on.
  for (const [created, times] of [[at, 1], [new Date(tick - 86400000).toISOString(), 0]]) {
    row.created_at = created;
    const born = await look({ pulls: {}, pullSince: tick }); assert.equal(born.events.length, times);
    assert.equal((await look(born.after)).events.length, 0);
  }
  delete row.created_at;
  // A row shows what a person reads in the comment, and of an edited one what was added.
  reviews = [];
  const rabbit = (body, more) => ({ id: 70, user: { login: 'rabbit[bot]', type: 'Bot' }, body, updated_at: at, ...more });
  const hidden = '<!-- made by a tool -->\n\n**<picture><img src="https://x.y/a.svg" alt=""></picture> Minor** \u00b7 _Low value_\n\n**Use a [lock](https://x.y).** `a_b*<T>` stays\n\n<!-- mark -->';
  const shown = async (before, body, more) => { comments = [rabbit(body, more)]; const seen = await look(before); assert.equal(seen.events.length, 0); return [seen.after, seen.skipped.map(x => x.title)]; };
  const [known, title] = await shown(first.after, hidden);
  assert.deepEqual(title, ['#1 rabbit[bot]: Minor \u00b7 Low value Use a lock. a_b*<T> stays']);
  assert.deepEqual((await shown(known, hidden + '\n\nConfirmed as addressed'))[1], ['#1 rabbit[bot]: Confirmed as addressed']);
  assert.deepEqual((await shown(known, hidden.replace('Minor', 'Major')))[1], ['#1 rabbit[bot]: Major \u00b7 Low value']);
  assert.deepEqual((await shown(known, '**Minor**'))[1], ['#1 rabbit[bot]: Minor']);
  const older = structuredClone(known); delete older.pulls[key].lines;   // as saved by the version before
  assert.deepEqual((await shown(older, hidden))[1], [], 'the same comment is no news after the update');
  assert.match((await shown(older, hidden + '\n\nConfirmed'))[1][0], /: Minor .* stays Confirmed$/);
  assert.deepEqual((await shown(first.after, '<!-- only hidden -->'))[1], ['#1 rabbit[bot]: no text']);
  assert.doesNotMatch((await shown(first.after, 'gh<b></b>p_' + 'a'.repeat(36)))[1][0], /ghp_a/, 'a key is hidden also when a tag splits it');
  const { words, marks } = require('../plugins/Bots/core/words');
  for (const [raw, plain] of [['See <https://example.com/a_b_c>', 'See https://example.com/a_b_c'], ['~~~ts\nnew Map<K>()\n~~~\nend', 'new Map<K>() end'], ['    new Map<K, V>()', 'new Map<K, V>()'],
    ['`code` &#57344;0&#57345;', 'code \uE0000\uE001'], ['- [x] ~~old~~ **new**\n> 1 &lt; 2', 'old new 1 < 2'], ['```\nopen <b>', 'open <b>'], ['<!-- open', 'no text'], ['snake_case_name, 2 * 3 * 4', 'snake_case_name, 2 * 3 * 4']]) assert.equal(words(raw), plain);
  const long = 'word '.repeat(40).trim();
  for (const [was, is, news] of [[long, long + ' Fixed', 'Fixed'], ['Passed', 'Passed\nPassed', 'Passed'], ['No', 'Not fixed', 'Not fixed'], ['Fix', 'Fixed', 'Fixed'], ['Build', 'Build failed\nBuild passed', 'failed Build passed'], [long + '\nb', long + '\nb\nc', 'c'], ['a\nb', 'b\na', 'b a'], ['a\nb', 'a', 'a']]) assert.equal(words(is, marks(was)), news);
  assert.equal(marks('a\n'.repeat(41)), ''); assert.equal(marks('x'.repeat(65536)).length, 10);
  row.user.login = 'other'; reviews = []; comments = [];
  const alone = await look({}, [], false, [key, 'x/demo#2']);
  assert.equal(alone.errors[0]?.code, 'GH_404'); assert(alone.after.pulls[key]);
  comments = [comment('member', 9)]; row.failed = true; row.mergeable = false;
  for (const [repos, mine] of [[[], true], [['x/demo'], false]]) {
    routes = [];
    const combined = await look(alone.after, repos, mine, [key]);
    assert.equal(combined.events[0]?.reason, 'Maintainer or reviewer commented');
    assert.equal(routes.filter(r => r.includes('/issues/1/comments')).length, 1);
    assert.deepEqual(combined.skipped.map(x => x.reason).sort(), ['A check failed on the newest commit', 'Merge conflict']);
  }
  row.state = 'closed'; row.closed_at = at;
  const closed = await look(alone.after, [], false, [key]);
  assert(closed.events[0]?.reason.includes('PR closed'));
  // What the person closed or merged is no news to them, on their own pull request and on one they follow.
  const kept = [comments, row.failed, row.mergeable]; comments = []; row.failed = false; row.mergeable = true;
  for (const author of ['test', 'other']) for (const merged of [false, true]) for (const who of ['Test', 'keeper', undefined]) {
    row.user.login = author; closer = who; row.merged = merged; row.merged_by = merged && who ? { login: who } : null;
    const told = await look(alone.after, [], false, [key]);
    assert.deepEqual([told.events.length, told.events[0]?.pr.login], who === 'Test' ? [0, undefined] : [1, who ?? author], `${author}, ${merged}, ${who}`);
    assert.equal((await look(told.after, [], false, [key])).events.length, 0, 'once');
  }
  // Its very first read fails, and somebody closes it before the next look.
  row.user.login = 'test'; closer = 'keeper'; row.merged = false; row.merged_by = null; row.state = 'open'; row.closed_at = null;
  for (const mine of [true, false]) {
    const start = await pulls(['x/demo'], mine, { pulls: {}, pullSince: tick - 60000 }, async route => { if (route.endsWith('/pulls/1')) throw Error('offline'); return get(route); }, tick);
    row.state = 'closed'; row.closed_at = at; let state = start.after;
    for (const [minutes, count] of [[15, 1], [30, 0]]) { const seen = await pulls(['x/demo'], mine, state, get, tick + minutes * 60000); assert.equal(seen.events.length, count, `first read failed, ${mine}, ${minutes}`); state = seen.after; }
    row.state = 'open'; row.closed_at = null;
  }
  row.state = 'closed'; row.closed_at = at;
  // GitHub fails when it is asked who closed it, and answers only at a much later look.
  row.user.login = 'test'; closer = 'keeper'; row.merged = false; row.merged_by = null;
  for (const [mine, watch] of [[true, []], [false, [key]]]) {
    let state = { ...alone.after, pullSince: tick, pulls: { [key]: { ...alone.after.pulls[key], own: true } } };
    for (const [minutes, broken, count] of [[15, true, 0], [30, true, 0], [45, false, 1], [60, false, 0]]) {
      const seen = await pulls([], mine, state, async route => { if (broken && route.endsWith('/issues/1')) throw Error('offline'); return get(route); }, tick + minutes * 60000, watch);
      assert.equal(seen.events.length, count, `${mine}, after ${minutes} minutes`); state = seen.after;
    }
  }
  [comments, row.failed, row.mergeable] = kept; row.user.login = 'other'; closer = undefined; row.merged = false; row.merged_by = null;
  routes = []; await look(closed.after, [], false, [key]);
  assert.deepEqual(routes, ['user', 'repos/x/demo/pulls/1']);
  row.state = 'open'; row.closed_at = null; comments.push(comment('member', 10, '@test'));
  assert((await look(closed.after, [], false, [key])).events[0]?.reason.includes('You were mentioned'));
  comments = [comment('member', 20)]; reviews = [];
  const added = await look({ pulls: {}, pullSince: tick }, [], false, [key]);
  row.state = 'closed'; row.closed_at = at;
  const initiallyClosed = await look({}, [], false, [key]);
  assert.equal(initiallyClosed.after.pulls[key].seen, undefined);
  row.state = 'open'; row.closed_at = null;
  const firstOpen = await look(initiallyClosed.after, [], false, [key]);
  row.user.login = 'test'; comments = []; reviews = [{ ...review('reviewer', 50), body: 'Looks good @test' }];
  const approved = await look({});
  reviews[0] = { ...reviews[0], state: 'DISMISSED' };
  const dismissed = await look(approved.after);
  row.state = 'closed'; row.merged = true; row.closed_at = at; row.merged_at = at; row.merged_by = { login: 'test' };
  const selfMerge = await look(dismissed.after, [], false, [key]);
  const failures = [];
  for (const [label, actual] of [['added PR', added], ['first open look', firstOpen], ['dismissed review', dismissed], ['own merge', selfMerge]]) {
    if (actual.events.length) failures.push(label);
  }
  assert.deepEqual(failures, []);
  assert.notEqual(dismissed.after.pulls[key].seen['review:50'], approved.after.pulls[key].seen['review:50']);
  assert(selfMerge.skipped.some(x => x.reason === 'PR merged'));
  row.state = 'open'; row.merged = false; row.closed_at = row.merged_at = null;
  const api = bots({ dir, timers: { setTimeout() {}, clearTimeout() {} }, get });
  api.add({ name: 'Legacy', projects: ['x/demo'] });
  assert.match(await tool(api, null, { do: 'add', name: 'Watch', watch: [key, 'https://github.com/X/Demo/pull/1'] }), /Added Watch/);
  assert.deepEqual(api.list()[1].watch, [key]);
  assert.match(await tool(api, null, { do: 'list', bot: 'watch' }), /x\/demo#1/);
  assert.match(await tool(api, null, { do: 'change', bot: 'watch', watch: ['https://elsewhere/x/demo/pull/1'] }), /could not/);
  assert.throws(() => api.change('watch', { watch: Array.from({ length: 21 }, (_, i) => `x/demo#${i + 1}`) }));
  await api.look('watch'); assert.equal(api.list()[1].pendingJobs, 0);
  api.stop();
  const reloaded = bots({ dir, timers: { setTimeout() {}, clearTimeout() {} } });
  assert.deepEqual(reloaded.list().map(b => b.id), ['legacy', 'watch']); reloaded.stop();
}

async function scheduleTest(dir) {
  const minute = 60000, day = 1440 * minute, begin = Date.UTC(2026, 0, 5);
  let time = begin, waits = [];
  const start = () => { waits = []; return bots({ dir, now: () => time, timers: { setTimeout(fn, ms) { waits.push(ms); return fn; }, clearTimeout() {} } }); };
  let api = start();
  api.add({ name: 'Daily', job: 'Look', every: 1440 });
  assert.equal(waits.at(-1), day);
  api.stop(); time += 20 * 60 * minute; api = start();
  assert.equal(waits.at(-1), 4 * 60 * minute, 'a restart does not begin the day anew');
  api.change('daily', { who: 'Someone' });
  assert.equal(waits.at(-1), 4 * 60 * minute, 'nor does another change');
  api.change('daily', { every: 60 });
  assert.equal(waits.at(-1), 60 * minute);
  api.stop(); time += 9 * day; api = start();
  assert.equal(waits.at(-1), minute, 'what was missed runs soon');
  api.turn('daily', false); time += day; api.turn('daily', true);
  assert.equal(waits.at(-1), 60 * minute, 'turned on, it begins anew');
  api.stop(); time -= 30 * day; api = start();
  assert.equal(waits.at(-1), 60 * minute, 'a clock set back does not stop it');
  api.stop();

  // A job that is due: `app` is asked for once per paid start.
  let paid = 0, fire;
  const other = path.join(dir, 'due'), state = path.join(other, 'daily/state.json'), timers = { setTimeout(fn, ms) { fire = fn; waits.push(ms); return fn; }, clearTimeout() {} };
  api = bots({ dir: other, now: () => time, app: () => { paid++; }, timers });
  api.add({ name: 'Daily', job: 'Look', every: 1440, perDay: 1 });
  const put = more => fs.writeFileSync(state, JSON.stringify({ ...JSON.parse(fs.readFileSync(state)), ...more }));
  time += day; put({ budget: { time, starts: [time - day + 2 * minute] } });
  await fire();
  assert.equal(paid, 0); assert.equal(waits.at(-1), 2 * minute, 'the limit moves it to when it is free, not by a day');
  time += 2 * minute;
  fs.mkdirSync(state + '.tmp');   // nothing can be saved
  await fire();
  assert.equal(paid, 0, 'nothing is paid that a restart would repeat'); assert.equal(waits.at(-1), minute);
  fs.rmdirSync(state + '.tmp');
  await fire();
  assert.equal(paid, 1); assert.equal(waits.at(-1), day);
  api.stop();
}

async function act(root) {
  const dir = path.join(root, 'data', 'Bots'), place = path.join(root, 'project');
  fs.mkdirSync(place, { recursive: true });
  let sent = 0, pending, last, swap;
  const options = { dir, ...fake(async opts => {
    last = opts;
    sent++;
    while (pending) await new Promise(setImmediate);
    return 'Done';
  }, () => swap?.()), timers: { setTimeout() {}, clearTimeout() {} } };
  const api = bots(options), add = { do: 'add', name: 'Do', job: 'Edit', may: 'auto', place };
  const call = (input, mode) => tool(api, null, { bot: 'do', ...input }, undefined, mode);
  const alias = path.join(root, 'alias');
  fs.symlinkSync(place, alias, 'junction');
  fs.mkdirSync(dir, { recursive: true });
  for (const folder of [alias, undefined, '.', root, dir, path.dirname(dir), path.parse(place).root, require('os').homedir(), __filename, path.join(root, 'missing'), path.join(root, 'pRiVaTe')]) {
    assert.throws(() => api.add({ ...add, place: folder }));
  }
  for (const mode of [undefined, 'plan', 'dontAsk', 'default', 'acceptEdits']) assert.doesNotMatch(await call({ ...add, mode: 'auto' }, mode), /Added/);
  const { may: _, ...plain } = add;
  for (const mode of [undefined, 'plan', 'dontAsk']) assert.doesNotMatch(await call(plain, mode), /Added/);
  for (const [mode, may] of [['bypassPermissions', 'auto'], ['auto', 'auto'], ['acceptEdits', 'acceptEdits']]) {
    assert.match(await call({ ...plain, name: mode }, mode), new RegExp(`May: ${may},`), 'auto at most, unless told otherwise');
    api.remove(mode.toLowerCase());
  }
  const reader = await call({ ...plain, name: 'Reader', place: undefined }, 'auto');
  assert.match(reader, /Only read/); assert.doesNotMatch(reader, /every/, 'no schedule, nothing watched');
  assert.match(await tool(api, null, { do: 'change', bot: 'reader', every: 60, projects: ['x/demo'], minutes: 5 }, undefined, 'auto'), /Follows demo every 5 min, 0 unseen. Repeats its job every 60 min\./);
  assert.doesNotMatch(await tool(api, null, { do: 'change', bot: 'reader', perDay: 0 }, undefined, 'auto'), /Repeats/);
  await tool(api, null, { do: 'off', bot: 'reader' }, undefined, 'auto');
  assert.doesNotMatch(await tool(api, null, { do: 'list' }), /every/, 'one that is off does nothing by itself');
  assert.match(await tool(api, null, { do: 'change', bot: 'reader', place }, undefined, 'auto'), /May: auto,/);
  assert.match(await tool(api, null, { do: 'change', bot: 'reader', place }, undefined, 'bypassPermissions'), /May: auto,/, 'one that has a mode keeps it');
  api.remove('reader');
  assert.match(await call(add, 'auto'), /Added/);
  const loaded = bots(options);
  assert.equal(loaded.list()[0].place, place);
  assert.equal(loaded.list()[0].may, 'auto'); loaded.stop();
  for (const may of ['bypassPermissions', 'auto', 'acceptEdits', 'default', 'auto']) {
    assert.match(await call({ do: 'change', may }, may), new RegExp(may));
  }
  assert.match(await call({ do: 'list' }), /auto/);
  for (const change of [{ job: 'Other' }, { who: 'Other' }, { place }, { code: [] }, { may: 'bypassPermissions' }]) {
    assert.match(await call({ do: 'change', ...change }, 'acceptEdits'), /mode/);
  }
  assert.match(await call({ do: 'run', job: 'Edit' }, 'default'), /mode/);
  const gaps = [];
  api.change('do', { may: 'bypassPermissions' });
  await call({ do: 'change', may: 'auto' }, 'default');
  if (api.list()[0].may !== 'bypassPermissions') gaps.push('mode ceiling');
  assert.match(await call({ do: 'change', may: 'acceptEdits' }, 'acceptEdits'), /acceptEdits/);
  swap = () => { fs.renameSync(place, place + '-old'); fs.mkdirSync(place); };
  api.run('do'); await new Promise(setImmediate);
  assert.equal(sent, 0);
  // An approved folder that the bot only reads is watched in the same way.
  const extra = path.join(path.dirname(place), 'extra-reading');
  fs.mkdirSync(extra);
  swap = () => { fs.renameSync(extra, extra + '-old'); fs.mkdirSync(extra); };
  api.run('do', { folders: [extra] });
  while (api.list()[0].state === 'working') await new Promise(setImmediate);
  assert(fs.existsSync(extra + '-old')); assert.equal(sent, 0);
  swap = undefined;
  await call({ do: 'change', may: '' }, 'dontAsk');
  assert(!api.list()[0].may && !api.list()[0].place);
  let batch;
  options.timers.setTimeout = fn => { batch = fn; return 1; };
  api.add({ name: 'Target', job: 'Continue' });
  fs.writeFileSync(path.join(dir, 'do/state.json'), JSON.stringify({ finished: { root: 'one', outside: false } }));
  const hand = { why: 'Why', done: 'Done', proof: 'Proof', needed: 'Next' };
  assert.match(api.handover('do', 'target', hand), /queued/);
  api.change('target', { may: 'auto', place });
  await batch();
  if (last.permissionMode !== 'dontAsk') gaps.push('handover');
  assert.match(api.handover('do', 'target', { ...hand, why: 'Again' }), /queued/);
  const store = require('../plugins/Bots/core/state').states(dir);
  const [item] = store.load('target').outbox;
  assert.equal(item.may, 'auto'); assert.equal(item.place, place);
  fs.mkdirSync(path.join(dir, 'odd'));
  fs.writeFileSync(path.join(dir, 'odd/state.json'), JSON.stringify({ outbox: [{ ...item, may: ['auto'] }] }));
  assert(store.load('odd').damaged);
  await batch();
  assert.equal(last.permissionMode, 'auto');
  const tick = () => new Promise(resolve => setImmediate(resolve));
  pending = true;
  api.run('target', { job: 'Wait' });
  await tick();
  const sentBefore = sent;
  api.run('target', { job: 'Next' });
  pending = false;
  api.change('target', { may: 'default' });
  await tick(); await tick();
  if (sent !== sentBefore + 1 || last.permissionMode !== 'dontAsk') gaps.push('waiting job');
  assert.deepEqual(gaps, []);
  api.stop();
  for (const odd of [{ may: ['auto'], place }, { may: 'auto', place: root }, { may: 'other', place }]) {
    fs.writeFileSync(path.join(dir, 'do/settings.json'), JSON.stringify({ id: 'do', on: false, name: 'Old', projects: [], ...odd }));
    const saved = bots(options);
    assert(!saved.list()[0].may); saved.stop();
  }
}

const dir = fs.mkdtempSync(path.join(process.argv.slice(2).find(arg => arg !== '--wakes-only') || require('node:os').tmpdir(), 'bots-work-'));
process.exitCode = 1;   // until the end is reached
scheduleTest(path.join(dir, 'schedule')).then(() => act(path.join(dir, 'act'))).then(() => wakesTest(path.join(dir, 'wakes'))).then(marksTest).then(() => explicitTest(path.join(dir, 'explicit'))).then(() => process.argv.includes('--wakes-only') ? undefined : test(dir)).then(() => { process.exitCode = 0; console.log('Bots work tests passed'); }, err => {
  console.error(err);
  process.exitCode = 1;
}).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
