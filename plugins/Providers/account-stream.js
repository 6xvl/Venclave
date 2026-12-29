const harmless = new Set(['LANG', 'LC_ALL', 'NO_COLOR', 'TERM']);
function safeArgs(args) {
  for (let i = 0; i < args.length; i++) {
    const flag = args[i].split('=')[0];
    if (/^--.*(?:auth|token|api-key|url|endpoint|gateway|proxy|header|credential|env$)/i.test(flag)) return false;
    if (flag !== '--settings') continue;
    try {
      const settings = JSON.parse(args[i] === flag ? args[++i] : args[i].slice(flag.length + 1));
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return false;
      if (Object.keys(settings).some(k => /auth|credential|apiKey|token|endpoint|baseUrl/i.test(k))) return false;
      if (Object.keys(settings.env || {}).some(k => !harmless.has(k))) return false;
    } catch { return false; }
  }
  return true;
}

function protect(proc, find, expected, report) {
  const input = proc.stdin;
  const write = input.write.bind(input), held = [];
  let finish;
  let checking = 0;
  let stopped = false, query, pending = [];
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try { Promise.resolve(query?.interrupt?.()).catch(() => {}); } catch {}
    try { proc.kill(); } catch {}
    report('Claude account could not be verified. This chat stopped to keep the accounts separate.');
  };
  proc.once('exit', () => {
    const lost = checking && !stopped;
    stopped = true;
    if (lost) report('Claude stopped before this account could be verified.');
  });
  async function check() {
    checking++;
    const timer = setTimeout(stop, 20000);
    try {
      while (!stopped && !query) {
        await new Promise(resolve => setTimeout(resolve, 10));
        query = find();
      }
      if (stopped) return;
      const [info, email] = await Promise.all([query.accountInfo(), expected()]);
      if (typeof email !== 'string' || !email || info?.email !== email) return stop();
      if (!--checking && !stopped) {
        if (held.length) write(Buffer.concat(held.splice(0)));
        finish?.();
      }
    } catch { stop(); } finally { clearTimeout(timer); }
  }
  function filter(chunk, encoding, final) {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk, encoding) : Buffer.from(chunk || []);
    if (!final && !bytes.includes(10)) {
      if (bytes.length) pending.push(bytes);
      return Buffer.alloc(0);
    }
    const data = pending.length ? Buffer.concat([...pending, bytes]) : bytes;
    pending = [];
    let at = 0;
    const parts = [];
    while (at < data.length) {
      const newline = data.indexOf(10, at);
      if (newline < 0 && !final) break;
      const end = newline < 0 ? data.length : newline + 1;
      const raw = data.subarray(at, end);
      at = end;
      let message;
      try { message = JSON.parse(raw.toString()); } catch {
        if (!raw.toString().trim()) continue;
        stop(); return Buffer.alloc(0);
      }
      if (message?.type === 'user' && checking) { held.push(raw); continue; }
      if (message?.type !== 'update_environment_variables') { parts.push(raw); continue; }
      const vars = message.variables || {};
      const keys = Object.keys(vars).filter(k => harmless.has(k) && typeof vars[k] === 'string');
      // A requested acknowledgement must come from the engine, even for an empty update.
      if (keys.length || message.request_id != null) parts.push(Buffer.from(JSON.stringify({ type: message.type, request_id: message.request_id,
        variables: Object.fromEntries(keys.map(k => [k, vars[k]])) }) + '\n'));
      if (keys.length !== Object.keys(vars).length) check();
    }
    if (at < data.length) pending.push(Buffer.from(data.subarray(at)));
    return Buffer.concat(parts);
  }
  for (const method of ['write', 'end']) {
    const original = input[method];
    input[method] = function (chunk, encoding, callback) {
      if (typeof chunk === 'function') { callback = chunk; chunk = undefined; }
      if (typeof encoding === 'function') { callback = encoding; encoding = undefined; }
      const data = stopped ? Buffer.alloc(0) : filter(chunk, encoding, method === 'end');
      if (method === 'end' && held.length) {
        write(data);
        finish = () => original.call(this, callback);
        return this;
      }
      return original.call(this, data, callback);
    };
  }
  check();
}
module.exports = { safeArgs, protect };
