const fs = require('node:fs');
const actions = require('../plugin-actions');
const policy = require('./policy');
const updates = require('./updates');

const fields = { version: [], update: [], list: [], show: ['plugin'], on: ['plugin'], off: ['plugin'], set: ['plugin', 'setting', 'value'], themes: [], theme: ['id', 'mode'] };
const lower = s => s.toLowerCase();
const line = s => String(s ?? '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 160);
const panelOnly = 'Change this in the panel.';

function identity(host, plugin) {
  const entry = host.entries.get(plugin.name);
  const file = host._catalog().get(plugin.name)?.file;
  if (!file) {
    if (!plugin.waiting) throw new Error('Plugin disappeared');
    return [entry, host.entries.get('Updates')];
  }
  const { dev, ino, size, mtimeNs, ctimeNs } = fs.statSync(file, { bigint: true });
  return [entry, file, dev, ino, size, mtimeNs, ctimeNs];
}

function commands(host, confirm, live, root) {
  let busy = false;
  const themes = () => actions.running(host, 'Themes').status().themes.filter(t => !t.error);
  const current = () => {
    try { return actions.running(host, 'Themes').status().chosen; }
    catch { return { light: null, dark: null }; }
  };
  const catalog = () => {
    const plugins = host.status();
    try { for (const p of actions.running(host, 'Updates').status().waiting) if (!plugins.some(x => lower(x.name) === lower(p.name))) plugins.push({ ...p, enabled: false, waiting: true, settings: [] }); } catch {}
    return plugins;
  };
  return async input => {
    const op = input?.do;
    if (!input || typeof op !== 'string' || !Object.hasOwn(fields, op) || Object.keys(input).length !== fields[op].length + 1 ||
      fields[op].some(k => !Object.hasOwn(input, k) || (k !== 'value' && !(typeof input[k] === 'string' && policy.word.test(input[k]))))) return 'Invalid Venclave command or arguments.';
    if (busy) return 'Another Venclave change is pending. Try again when it finishes.';
    busy = true;
    try {
      if (op === 'version' || op === 'update') return await updates(host, op, confirm, live, root);
      if (op === 'themes') return themes().map(t => ({ id: t.id, name: line(t.name) }));
      if (op === 'theme') {
        const mode = lower(input.mode);
        if (!['dark', 'light', 'both'].includes(mode)) return 'Mode must be dark, light or both.';
        const all = themes(), t = all.find(t => lower(t.id) === lower(input.id));
        if (!t) return 'Unknown theme ID; use themes.';
        await actions.theme(host, t.id, mode);
        return host.entries.get('Themes')?.started ? `Theme ${t.id} saved for ${mode}.` : 'Theme saved, but Themes did not start.';
      }
      const plugins = catalog();
      if (op === 'list') return { plugins: plugins.map(p => ({ name: line(p.name), on: p.enabled, description: line(p.description), error: p.error ? 'See the plugin card for its error.' : null })), themes: current() };
      const find = () => catalog().find(p => lower(p.name) === lower(input.plugin));
      const p = plugins.find(p => lower(p.name) === lower(input.plugin));
      if (!p) return 'There is no plugin with that name; use list.';
      if (op === 'show') return { plugin: line(p.name), settings: p.settings.map(s => {
        const { key, label, type, options, min, max, step, value } = s;
        const name = { key, label: line(label) };
        return policy.visible(p, s) ? { ...name, type, options: type === 'switch' ? [false, true] : options, min, max, step, value } : { ...name, note: panelOnly };
      }) };
      if (p.core || p.blocked) return 'That plugin cannot be changed by chat.';
      if (op !== 'set' && p.enabled === (op === 'on')) return p.error ? 'The plugin is enabled but has an error. See the panel.' : 'Already ' + op + '.';
      const s = op === 'set' && p.settings.find(s => lower(s.key) === lower(input.setting));
      let value = input.value;
      if (op === 'set') {
        if (!s) return 'There is no setting with that name; use show.';
        if (!policy.visible(p, s)) return panelOnly;
        if (s.type === 'choice' && typeof value === 'string') value = s.options.includes(value) ? value : s.options.find(o => lower(o) === lower(value));
        if (!host.acceptsSetting(s, value)) return 'Invalid value for that setting. Use show to check the allowed values.';
        if (s.value === value) return 'Already set to that value.';
      }
      if (policy.ask(host, p, op, s)) {
        const before = identity(host, p);
        const decision = await confirm(s ? `Set ${p.name}.${s.key} to ${JSON.stringify(value)}?` : `Turn ${op} ${p.name}?`);
        if (decision !== 'Allow') return `No change: ${decision}.`;
        if (!live()) return 'No change: Control reloaded.';
        const now = find();
        if (JSON.stringify(now) !== JSON.stringify(p) || identity(host, now).some((part, i) => part !== before[i])) return 'No change: plugin changed while waiting. Try again.';
      }
      const list = s ? await actions.setting(host, p.name, s.key, value) : await actions.enabled(host, p.name, op === 'on');
      const result = list.find(x => x.name === p.name);
      if (!result) return 'Plugin is no longer available.';
      return result.error || (result.enabled && !result.started) ? 'Choice saved, but the plugin has an error. See the panel.' : 'Saved.';
    } catch { return 'Venclave could not complete the request. Check the panel for the current state.'; }
    finally { busy = false; }
  };
}

module.exports = commands;
