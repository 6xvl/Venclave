const listeners = new Set();

function running(host, name) {
  const entry = host?.entries.get(name);
  if (!entry?.started || entry.error) throw new Error(`${name} is not running`);
  return entry.module;
}

function watch(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function change(work) {
  const result = await work();
  for (const listener of listeners) { try { listener(); } catch {} }
  return result;
}

function enabled(host, name, on) {
  return change(async () => {
    if (on && !host._catalog().has(name)) {
      await running(host, 'Updates').accept(name);
      if (!host._catalog().has(name)) throw new Error('Plugin is not available');
    }
    return host.setEnabled(name, on);
  });
}

function setting(host, name, key, value) {
  return change(() => host.setSetting(name, key, value));
}

function theme(host, id, mode) {
  return change(() => mode === 'both' ? host.setSettings('Themes', { light: id, dark: id }) : host.setSetting('Themes', mode, id));
}

module.exports = { running, watch, enabled, setting, theme };
