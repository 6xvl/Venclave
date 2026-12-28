// Runs a plugin as its own process and carries messages to and from its gate, one JSON object a line.
//   to the plugin:    {"event":"start|page|timer|answer|stop","id":1,"data":...}   {"id":7,"result":...}   {"id":7,"error":"..."}
//   from the plugin:  {"done":1} or {"done":1,"error":"..."} for every event  {"id":7,"call":"css","args":["..."]}
// Anything else it prints lands in the log. A plugin that crashes, hangs or floods is ended; Claude goes on.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const EVENT_MS = 10000;
const STOP_MS = 1500;
const MAX_LINE = 8 * 1024 * 1024;
const running = new Set();
process.on('exit', () => { for (const p of running) { try { p.kill(); } catch (e) {} } });

// Reads a stream line by line, at most LINES of them each TICK_MS. Past that the stream waits, and so does a plugin
// that prints without end, instead of Claude.
const LINES = 50;
const TICK_MS = 100;
function lines(stream, onLine, onFlood) {
  let rest = '', queue = [], left = LINES, timer = null;
  const work = () => {
    while (queue.length && left > 0) { left--; onLine(queue.shift()); }
    if (queue.length) stream.pause(); else stream.resume();
    if (left < LINES && !timer) timer = setTimeout(() => { timer = null; left = LINES; work(); }, TICK_MS);
  };
  const add = l => { if (l.trim()) queue.push(l.replace(/\r$/, '')); };
  stream.setEncoding('utf8');
  stream.on('error', () => {});
  stream.on('data', d => {
    const parts = (rest + d).split('\n');
    rest = parts.pop();
    if (rest.length > MAX_LINE) { rest = ''; onFlood(); return; }
    parts.forEach(add);
    work();
  });
  // The end of the process: its last lines say why, so those are read and the rest is not.
  return () => {
    clearTimeout(timer);
    timer = left = 0;
    add(rest);
    if (queue.length > LINES) onLine('(' + (queue.length - LINES) + ' lines left out)');
    queue.slice(-LINES).forEach(onLine);
    queue = [];
    stream.destroy();
  };
}

// Ends a plugin with everything it started.
function kill(child) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    .on('error', () => child.kill()).on('exit', code => { if (code) child.kill(); });
}

function runProcess(name, file, lang, tools) {
  let live = null;

  async function start(ctx) {
    const [program, ...args] = await lang.command(file, { ...tools, log: ctx.log });
    const gate = ctx.gate;
    // It starts in a folder of its own: a file written next to the source would look like an edit.
    const home = path.join(gate.dataDir, name);
    fs.mkdirSync(home, { recursive: true });
    const child = spawn(program, args, {
      cwd: home, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, VENCLAVE_PLUGIN: name, VENCLAVE_DIR: path.dirname(file), PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    });
    running.add(child);
    const me = live = { child, waiting: new Map(), next: 1, stopping: false, lastError: '', exited: null };
    let failed = null;

    const fail = why => {
      if (me.stopping || failed) return;
      failed = new Error(why);
      for (const w of me.waiting.values()) w.no(failed);
      me.waiting.clear();
      kill(child);
      ctx.failed(why);
    };
    const write = msg => { if (child.stdin.writable) child.stdin.write(JSON.stringify(msg) + '\n'); };
    me.send = (event, data, ms = EVENT_MS) => new Promise((yes, no) => {
      if (failed) { no(failed); return; }
      const id = me.next++;
      const timer = setTimeout(() => { fail('no answer to "' + event + '" for ' + ms / 1000 + ' seconds, so it was ended'); no(failed || new Error('no answer')); }, ms);
      const end = f => v => { clearTimeout(timer); f(v); };
      me.waiting.set(id, { yes: end(yes), no: end(no) });
      write({ event, id, data });
    });

    const finish = [];   // reads what is left of its output
    me.exited = new Promise(done => {
      let over = false;
      const end = code => {
        if (over) return;
        over = true;
        running.delete(child);
        finish.forEach(f => f());
        fail('it ended by itself' + (code ? ' (code ' + code + ')' : '') + (me.lastError ? ': ' + me.lastError : ''));
        done();
      };
      child.on('error', e => { running.delete(child); fail(e.code === 'ENOENT' ? program + ' was not found' : e.message); done(); });
      child.on('close', end);
      // Something it started can hold its output open for as long as it likes. The plugin itself is gone.
      child.on('exit', code => setTimeout(end, 300, code));
    });
    child.stdin.on('error', () => {});   // it ended; 'close' tells
    finish.push(lines(child.stderr, l => { me.lastError = l.slice(0, 300); ctx.log(l.slice(0, 2000)); }, () => fail('it printed too much without a line break')));
    finish.push(lines(child.stdout, l => {
      let m = null;
      if (l[0] === '{') { try { m = JSON.parse(l); } catch (e) {} }
      if (m && m.done !== undefined) {
        const w = me.waiting.get(m.done);
        me.waiting.delete(m.done);
        if (w) m.error === undefined ? w.yes() : w.no(new Error(String(m.error)));
      } else if (m && typeof m.call === 'string') {
        gate.call(m.call, m.args).then(
          v => write({ id: m.id, result: v === undefined ? null : v }),
          e => write({ id: m.id, error: String(e && e.message || e) }));
      } else ctx.log(l.slice(0, 2000));
    }, () => fail('it printed too much without a line break')));

    // A slow plugin gets one page or timer event at a time, not a growing pile.
    const busy = new Set();
    const pass = event => async data => {
      const key = event + data;
      if (busy.has(key)) return;
      busy.add(key);
      try { await me.send(event, data); } finally { busy.delete(key); }
    };
    gate.on('page', pass('page'));
    gate.on('timer', pass('timer'));
    gate.on('answer', data => me.send('answer', data));   // each comes once

    try { await me.send('start'); } catch (e) {
      await stop();
      throw e;
    }
    if (gate.pages().length) gate.emit('page');
  }

  async function stop() {
    const me = live;
    if (!me) return;
    live = null;
    const quiet = me.send('stop', undefined, STOP_MS).catch(() => {});
    me.stopping = true;
    await quiet;
    me.child.stdin.end();
    const timer = setTimeout(() => kill(me.child), 300);
    await me.exited;
    clearTimeout(timer);
  }

  return {
    name, description: '', defaultEnabled: false,
    startTimeout: lang.startTimeout,
    start, stop,
    status: () => ({ process: live ? live.child.pid : null }),
  };
}

module.exports = { runProcess };
