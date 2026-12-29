// Claude refuses a folder nobody trusted, and trusting the one around it is not enough when it has a hook of its own.
// So a bot has one folder for all its jobs: it is asked about once, and only a yes starts the job.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { bots } = require('../core/bots'), asker = require('../core/trust'), { work } = require('../core/worker');

async function job(answer, damaged, during = () => {}, mode, onUntrusted = () => {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bots-trust-'))), sessions = new Map(), saved = [], asked = [];
  let transcript, sent = 0;
  const app = {
    sessions, canRestartForModelNow: () => true, async updateSession() {}, async getSession(id) { return sessions.get(id); }, async getTranscript() { return transcript; },
    async startSession({ cwd, permissionMode }) {
      assert(fs.existsSync(path.join(cwd, '.claude/settings.json')));
      if (!saved.includes(cwd)) {
        onUntrusted(cwd);
        throw Object.assign(Error('Workspace requires trust approval before starting a session.'), damaged && { ccdErrorCode: 'trust_store_damaged' });
      }
      sessions.set('local', { cwd, permissionMode, backend: { kind: 'local' } }); return 'local';
    },
    async saveWorkspaceTrust(folder) { saved.push(folder); },
    async sendMessage(id, message, images, { messageUuid }) {
      sent++; transcript = [{ type: 'user', uuid: messageUuid }, { type: 'assistant', message: { content: [{ type: 'text', text: 'Done' }] } }];
      return { delivered: true };
    },
  };
  const api = bots({ dir, app: () => app, trust: async folder => { asked.push(folder); during(folder); return answer; }, timers: { setTimeout() {}, clearTimeout() {} } });
  try {
    const { tool } = require('../core/tool');
    await tool(api, null, { do: 'add', name: 'Scout', job: 'Read', mode: 'auto', trusted: true }, globalThis, mode);
    const extra = fs.mkdtempSync(path.join(dir, 'extra-'));
    for (let n = 0; n < 2; n++) {
      api.run('scout', { job: 'Look', folders: [extra] });
      for (let i = 0; i < 300 && api.list()[0].state === 'working'; i++) await new Promise(r => setTimeout(r, 10));
    }
    const own = f => f === path.join(dir, 'scout.work');
    return { ...api.list()[0], saved: saved.map(own), asked: asked.map(own), sent };
  } finally { api.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
}

// Stopped while the question is open: the job ends, and a late yes changes nothing.
async function stopped(early) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bots-trust-'))), over = new AbortController(), saved = [];
  let yes, asked;
  const open = new Promise(resolve => { asked = resolve; });
  const app = { sessions: new Map(), async startSession() { if (early) over.abort(); throw Error('Workspace requires trust approval before starting a session.'); }, async saveWorkspaceTrust(f) { saved.push(f); } };
  try {
    const done = work({ app, signal: over.signal, why: 'Now', trust: () => { asked(); return new Promise(resolve => { yes = resolve; }); }, bot: { id: 'scout', name: 'Scout', job: 'Read', memory: path.join(dir, 'scout.memory') } });
    if (!early) { await open; over.abort(); }
    assert.deepEqual(await Promise.race([done, new Promise(r => setTimeout(r, 2000, 'still waiting'))]), {});
    assert.equal(!!yes, !early, 'stopped before the question: none is asked'); yes?.(true); await new Promise(setImmediate); assert.deepEqual(saved, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

async function questions() {
  const answers = [], trust = asker(() => new Promise((resolve, reject) => answers.push({ resolve, reject })));
  const two = [trust('x'), trust('x')]; assert.equal(answers.length, 1); answers[0].resolve(true); assert.deepEqual(await Promise.all(two), [true, true]);
  const again = trust('x'); assert.equal(answers.length, 2, 'taken back in Claude: a new question'); answers[1].reject(Error('no window')); assert.equal(await again, false);
  const no = trust('x'); assert.equal(answers.length, 3, 'it was never shown'); answers[2].resolve(false); assert.equal(await no, false);
  assert.equal(await trust('x'), false); assert.equal(answers.length, 3, 'a no is not asked again');
  trust('y'); assert.equal(answers.length, 4, 'another bot has its own question');
}

(async () => {
  await stopped(); await stopped(true); await questions();
  const yes = await job(true), no = await job(false), broken = await job(true, true);
  assert.deepEqual([yes.result, yes.saved, yes.asked, yes.sent], ['Done', [true], [true], 2]);
  assert.deepEqual([no.saved, no.sent], [[], 0]); assert.match(no.trouble, /does not trust the folder of this bot/);
  assert.deepEqual([broken.saved, broken.asked, broken.sent], [[], [], 0]); assert.match(broken.trouble, /cannot read which folders/);
  for (const mode of ['default', 'dontAsk', 'plan', 'bypassPermissions', 'auto']) {
    const result = await job(true, false, undefined, mode);
    assert.deepEqual([result.result, result.saved, result.asked, result.sent], ['Done', [true], ['bypassPermissions', 'auto'].includes(mode) ? [] : [true], 2], mode);
  }
  const swapped = await job(true, false, folder => fs.writeFileSync(path.join(folder, '.claude/settings.json'), '{}'));
  assert.deepEqual([swapped.saved, swapped.sent], [[], 0], 'changed while the question was open');
  const autoSwap = await job(true, false, undefined, 'auto', folder => fs.writeFileSync(path.join(folder, '.claude/settings.json'), '{}'));
  assert.deepEqual([autoSwap.saved, autoSwap.asked, autoSwap.sent], [[], [], 0]);
  const foreign = await job(false, false, undefined, 'auto', folder => fs.writeFileSync(path.join(folder, '.mcp.json'), '{}'));
  assert.deepEqual([foreign.saved, foreign.sent], [[], 0], 'a file that is not ours: the person is asked, and a no counts'); assert(foreign.asked.length);
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bots-trust-'))), app = { sessions: new Map(), async startSession() { throw Error('no app'); } };
  const api = bots({ dir, app: () => app, timers: { setTimeout() {}, clearTimeout() {} } });
  try {
    const { tool } = require('../core/tool'), used = { time: Date.now(), starts: [Date.now()] };
    await tool(api, null, { do: 'add', name: 'Scout', job: 'Read', perDay: 1 });
    require('../core/state').states(dir).change('scout', state => ({ ...state, budget: used }));
    assert.match(await tool(api, null, { do: 'run', bot: 'scout', job: 'Look' }, globalThis, 'auto'), /limit is reached/);
    assert.equal(api.list()[0].trusted, undefined, 'nothing ran, so nothing is trusted');
  } finally { api.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('trusttest ok');
})();
