// Providers' engine wrapper only supplies per-launch variables for routed models.
function attach({ childProcess, ports = [], native }, folder, envOf) {
  const detach = [];
  function wrap(owner, key, make) {
    const original = owner[key], own = Object.hasOwn(owner, key);
    if (typeof original !== 'function') return;
    let active = true;
    const wrapped = make(original);
    const installed = owner[key] = function (...args) { return (active ? wrapped : original).apply(this, args); };
    detach.push(() => {
      active = false;
      if (owner[key] === installed) {
        if (own) owner[key] = original;
        else delete owner[key];
      }
    });
  }
  function extra(file, args) {
    if (!/claude-code[\\/].*claude(\.exe)?$/i.test(file) || !Array.isArray(args) || !args.includes('stream-json') || args.includes(folder)) return;
    for (const flag of ['--session-id', '--resume']) {
      const i = args.findIndex(a => a === flag || a.startsWith(flag + '='));
      if (i >= 0) return envOf(args[i] === flag ? args[i + 1] : args[i].slice(flag.length + 1));
    }
  }
  const add = args => [...args, '--plugin-dir', folder];
  wrap(childProcess, 'spawn', was => function (file, args, options) {
    const vars = extra(file, args);
    return vars ? was.call(this, file, add(args), { ...options, env: { ...(options?.env || process.env), ...vars } }) : was.apply(this, arguments);
  });
  for (const port of ports) wrap(port, 'postMessage', was => function (msg, ...rest) {
    const vars = msg?.type === 'spawn' && extra(msg.command, msg.args);
    return was.call(this, vars ? { ...msg, args: add(msg.args), env: { ...(msg.env || process.env), ...vars } } : msg, ...rest);
  });
  if (native) wrap(native, 'startProcess', was => function (start, ...rest) {
    if (!Array.isArray(start?.environment)) return was.apply(this, arguments);
    const args = (String(start.commandLine).match(/(?:[^\s"]|"(?:\\.|[^"\\])*")+/g) || []).map(a => a.replace(/"/g, ''));
    const vars = extra(start.program, args);
    if (!vars) return was.apply(this, arguments);
    const environment = start.environment.filter(line => !/^VENCLAVE_UNDO_(PORT|TOKEN)=/i.test(line));
    for (const [k, v] of Object.entries(vars)) environment.push(`${k}=${v}`);
    environment.sort((a, b) => a.toUpperCase() < b.toUpperCase() ? -1 : 1);
    return was.call(this, { ...start, commandLine: `${start.commandLine} --plugin-dir "${folder}"`, environment }, ...rest);
  });
  return () => detach.forEach(off => off());
}
module.exports = { attach };
