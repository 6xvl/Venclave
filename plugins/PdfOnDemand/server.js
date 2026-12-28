// One PDF server for everybody, started with the first real question and stopped when nobody asks any more.
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');

const START_MS = 60 * 1000;   // npx may have to download it first

class Server {
  // `command`: () => [program, args]. `roots`: () => the folders the chats let it read.
  constructor({ command, roots, idle, log }) {
    Object.assign(this, { command, roots, idle, log, child: null, waits: new Map(), next: 1, quiet: null });
  }
  get running() { return !!this.child; }

  ask(method, params, onId) {
    return this.start().then(() => new Promise((yes, no) => {
      const id = this.next++;
      this.waits.set(id, { yes, no });
      if (onId) onId(id);
      this.write({ id, method, params });
    })).finally(() => this.rest());
  }
  tell(method, params) { this.write({ method, params }); }
  // Whoever asked doesn't want to know any more. The server doesn't answer then, so nobody may wait for it.
  cancel(id, reason) {
    const wait = this.waits.get(id);
    if (!wait) return;
    this.waits.delete(id);
    this.tell('notifications/cancelled', { requestId: id, reason });
    wait.no(new Error('cancelled'));
  }

  // The chats' folders have changed: it asks for them again, and what comes next waits for that.
  refresh() {
    if (!this.child) return Promise.resolve();
    return new Promise(done => {
      const timer = setTimeout(done, 2000);
      this.asked = () => { clearTimeout(timer); setTimeout(done, 50); };
      this.tell('notifications/roots/list_changed');
    });
  }

  start() {
    clearTimeout(this.quiet);
    if (this.ready) return this.ready;
    const [program, args] = this.command();
    const child = this.child = spawn(program, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const text = new StringDecoder('utf8');
    let parts = [];
    child.stdout.on('data', data => {
      const lines = text.write(data).split('\n');
      parts.push(lines[0]);
      // What it still said when it was stopped is for nobody.
      for (const line of lines.slice(1)) { if (this.child === child) this.hear(parts.join('')); parts = [line]; }
    });
    child.stdin.on('error', () => {});
    const over = why => this.gone(child, why);
    child.on('error', e => over(e.message));
    child.on('exit', code => over('it ended with ' + code));
    const first = new Promise((yes, no) => {
      const timer = setTimeout(() => { no(new Error('the PDF server did not start')); this.stop(); }, START_MS);
      this.waits.set(0, { yes: r => { clearTimeout(timer); yes(r); }, no: e => { clearTimeout(timer); no(e); } });
      this.write({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: { roots: { listChanged: true } }, clientInfo: { name: 'venclave', version: '1' } } });
    });
    this.log('the PDF server starts');
    this.ready = first.then(hello => { this.hello = hello; this.tell('notifications/initialized'); return this.refresh(); });
    return this.ready;
  }
  stop() {
    const child = this.child;
    this.gone(child, 'it was stopped');
    // With npx in between it is more than one process.
    if (child && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
  }

  write(message) { if (this.child) this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n'); }
  hear(line) {
    let m;
    try { m = JSON.parse(line); } catch (e) { return; }
    if (m.method === 'roots/list') {
      // It only cuts off "file://", so the slash that belongs before a drive makes a folder it can't find.
      const roots = this.roots().map(r => ({ ...r, uri: r.uri.replace(/^file:\/\/\/(?=[a-z](:|%3A))/i, 'file://') }));
      this.write({ id: m.id, result: { roots } });
      if (this.asked) this.asked();
      this.asked = null;
    } else if (m.method && m.id !== undefined) this.write({ id: m.id, error: { code: -32601, message: 'not here' } });
    else if (this.waits.has(m.id)) {
      const wait = this.waits.get(m.id);
      this.waits.delete(m.id);
      if (m.error) wait.no(Object.assign(new Error(m.error.message), { rpc: m.error })); else wait.yes(m.result);
    }
  }
  gone(child, why) {
    if (!child || this.child !== child) return;
    this.child = this.ready = null;
    clearTimeout(this.quiet);
    this.log('the PDF server is off: ' + why);
    const waits = [...this.waits.values()];
    this.waits.clear();
    for (const w of waits) w.no(new Error('the PDF server is off: ' + why));
  }
  rest() {
    clearTimeout(this.quiet);
    if (!this.child || this.waits.size) return;
    this.quiet = setTimeout(() => this.stop(), this.idle);
    if (this.quiet.unref) this.quiet.unref();
  }
}
module.exports = { Server };
