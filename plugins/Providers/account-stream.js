const harmless = new Set(['LANG', 'LC_ALL', 'NO_COLOR', 'TERM']);
const remote = 'CLAUDE_CODE_SESSIONS_OAUTH_TOKEN';   // serves Remote Control only, never messages
const pins = new Set(['forceLoginMethod', 'forceLoginOrgUUID', 'forceLoginGatewayUrl', 'gatewayInternalNetworks',
  'inferenceIdpOidc', 'allowedAdminConsoleOrgUUIDs', 'apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport',
  'gcpAuthRefresh', 'proxyAuthHelper', 'customHeadersHelper', 'allowedProviders', 'inferenceProvider', 'inferenceGatewayOidc']);
// Only what can move Claude's own login or address. AWS_, GOOGLE_ and the like count for Claude only together with one of the USE_ names.
const loginEnv = /^(?:ANTHROPIC_|CLAUDE_(?:CONFIG_DIR|SECURESTORAGE_CONFIG_DIR)$|CLAUDE_CODE_USE_(?:ANTHROPIC_AWS|BEDROCK|FOUNDRY|GATEWAY|VERTEX)$|CLAUDE_(?:\w+_)?(?:OAUTH|AUTH|CREDENTIALS?|CREDS|TOKEN|API_KEY|BASE_URL|ENDPOINT|GATEWAY|PROVIDER|ORGANIZATION)(?:_|$))/i;
function override(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'settings';
  if ('env' in data && (!data.env || typeof data.env !== 'object' || Array.isArray(data.env))) return 'env';
  return Object.keys(data).find(k => pins.has(k)) || Object.keys(data.env || {}).find(k =>
    loginEnv.test(k) && !/^ANTHROPIC_(?:LOG$|(?:\w+_)?MODEL(?:_|$))/i.test(k));
}
function safeArgs(args, refused = () => {}) {
  for (let i = 0; i < args.length; i++) {
    const flag = args[i].split('=')[0];
    if (/^--.*(?:auth|token|api-key|url|endpoint|gateway|proxy|header|credential|env$)/i.test(flag)) return false;
    if (flag !== '--settings') continue;
    try {
      const settings = JSON.parse(args[i] === flag ? args[++i] : args[i].slice(flag.length + 1));
      const key = override(settings);
      if (key) { refused(key); return false; }
    } catch { return false; }
  }
  return true;
}

// `handed`: this account's own login was given at the start. Then the engine names it and tells no subscription.
function protect(proc, find, expected, report, handed) {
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
      const [info, verified] = await Promise.all([query.accountInfo(), expected()]);
      const right = handed ? info?.tokenSource === 'CLAUDE_CODE_OAUTH_TOKEN'
        : typeof info?.subscriptionType === 'string' && !!info.subscriptionType.trim() && !info.tokenSource;
      if (!verified || info?.apiProvider !== 'firstParty' || !right || info.apiKeySource) return stop();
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
      const keys = Object.keys(vars).filter(k => (harmless.has(k) || (handed && k === remote)) && typeof vars[k] === 'string');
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
module.exports = { safeArgs, protect, override };
