const path = require('node:path');
const { wrap } = require('../../_core/engines');
const { readPath } = require('./read-hook.cjs');

// Another bot can start before the first one has unwound its SDK wrappers.
const known = new WeakMap();
// The one-shot helper owns authentication, cancellation, usage accounting and process cleanup.
function find(modules) {
  for (const [file, mod] of Object.entries(modules)) {
    if (!/^index\.chunk/.test(path.basename(file))) continue;
    const functions = obj => Object.values(obj || {}).filter(f => typeof f === 'function');   // some of them are getters
    const run = functions(mod.exports).find(f => /persistSession:\s*(?:!1|false)/.test(f) && /settingSources:\s*\[\]/.test(f) && /owner\.stillHolds/.test(f) && /canUseTool/.test(f));
    if (!run) continue;
    if (known.has(run)) return known.get(run);
    // Its helpers are other parts of the app beside it. In the app `children` is empty. Two that fit: better none than the wrong one.
    const deps = Object.entries(modules).filter(([other]) => path.dirname(other) === path.dirname(file)).map(([, m]) => m.exports);
    const one = all => new Set(all).size === 1 ? all[0] : undefined;
    const owner = one(deps.flatMap(functions).filter(f => /stillHolds:/.test(f) && /accountUuid/.test(f)));
    const spawn = one(deps.filter(d => typeof d?.s === 'function' && /spawnClaudeCodeProcess/.test(d.s)));
    const ledger = one(deps.filter(d => typeof d?.r === 'function' && /\.origin/.test(d.r) && /onResult|\.usage/.test(d.r)));
    if (owner && spawn && ledger) {
      const engine = { run, owner, spawn, ledger };
      known.set(run, engine);
      return engine;
    }
  }
}

async function query(engine, app, job, turn) {
  const { cwd, mode, roots, valid, signal, model, charge, message } = job;
  const tools = roots ? ['Read'] : ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash'];
  const deny = { behavior: 'deny', message: 'This needs the person: put it in your result.' };
  const check = event => {
    try {
      if (signal.aborted || !valid()) return deny;
      if (roots) {
        const file_path = readPath(event, cwd, roots), { offset, limit } = event.tool_input;
        return { behavior: 'allow', updatedInput: { file_path, offset, limit } };
      }
    } catch {}
    return deny;
  };
  const canUseTool = async (tool_name, tool_input) => check({ hook_event_name: 'PreToolUse', cwd, tool_name, tool_input });
  const hook = async event => {
    const { behavior, updatedInput, message } = check(event);
    const output = roots || signal.aborted || !valid() ? { permissionDecision: behavior, permissionDecisionReason: message, updatedInput } : {};
    if (tools.includes(event.tool_name) && !turn.tools.includes(event.tool_name)) turn.tools.push(event.tool_name);
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', ...output } };
  };
  let ready = false, sent = false;
  const tag = `bot-${turn.id}`;
  const undo = wrap(engine.spawn, 's', was => function (options, ...args) {
    if (options.canUseTool === canUseTool) {
      if (options.persistSession !== false || options.cwd !== cwd || !valid() || signal.aborted) throw Error();
      options.env = { ...options.env, VENCLAVE_BOT: '1' };
      Object.assign(options, { tools, permissionMode: mode, strictMcpConfig: true, mcpServers: {}, plugins: [],
        settingSources: [], hooks: { PreToolUse: [{ hooks: [hook] }] }, extraArgs: { ...options.extraArgs, 'disable-slash-commands': null } });
      if (model) { options.model = model; delete options.fallbackModel; }
      if (mode === 'bypassPermissions') options.allowDangerouslySkipPermissions = true;
      turn.model = options.model || 'default';
      ready = true;
    }
    return was.call(this, options, ...args);
  });
  try {
    const restore = wrap(engine.ledger, 'r', was => function (context, result) {
      if (context.origin === tag && result.usage) {
        const u = result.usage;
        turn.input = u.input_tokens + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
        turn.output = u.output_tokens;
      }
      return was.apply(this, arguments);
    });
    try {
      return await engine.run({ label: 'Bot', tag, owner: engine.owner(() => app.managerOAuthAccount()), signal,
        cwd, firstPartyModel: model, effort: job.effort, systemPrompt: job.persona, tools, canUseTool,
        maxTurns: 64, timeoutMs: 1800000, disableAttachments: true, prompt: async () => {
          if (!ready || sent || signal.aborted || !valid()) return;
          sent = true;
          charge();
          if (valid() && !signal.aborted) return message();
        } });
    } finally { restore(); }
  } finally { undo(); }
}
module.exports = { find, query };
