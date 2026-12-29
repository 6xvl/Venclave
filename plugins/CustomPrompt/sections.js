'use strict';

const SECTION_DEFS = [
  { id: 'intro', label: 'Intro', marker: null },
  { id: 'harness', label: 'Harness', marker: '# Harness' },
  { id: 'capabilities', label: 'Capabilities', marker: '# Capabilities' },
  { id: 'session', label: 'Session-specific guidance', marker: '# Session-specific guidance' },
  { id: 'memory', label: 'Memory', marker: '# Memory' },
  { id: 'environment', label: 'Environment', marker: '# Environment' },
  { id: 'context', label: 'Context management', marker: '# Context management' },
  { id: 'desktop', label: 'Claude desktop app (Code tab)', marker: 'You are running inside the Claude desktop app (Code tab).' },
];

// A heading counts only as a whole line. The parts keep the order of the file, so nothing is lost or repeated.
function parsePrompt(text) {
  const source = text.replace(/\r\n/g, '\n');
  const found = SECTION_DEFS.map((def) => ({ def, start: def.marker ? ('\n' + source + '\n').indexOf('\n' + def.marker + '\n') : 0 }))
    .filter((f) => f.start >= 0)
    .sort((a, b) => a.start - b.start);
  return found
    .map(({ def, start }, i) => ({ ...def, text: source.slice(start, i + 1 < found.length ? found[i + 1].start : source.length).trimEnd() }))
    .filter((section) => section.text);
}

function settingSpecs(sections) {
  const settings = {};
  for (const section of sections) {
    settings[section.id + 'On'] = { type: 'switch', label: section.label, default: true };
    settings[section.id + 'Text'] = { type: 'text', label: section.label + ' text', default: section.text };
  }
  if (sections.length) {
    // A file without this part still gets what the app adds to each chat.
    const { label } = SECTION_DEFS.find((def) => def.id === 'desktop');
    settings.desktopOn = settings.desktopOn || { type: 'switch', label, default: true };
    settings.desktopText = settings.desktopText || { type: 'text', label: label + ' text', default: '' };
    settings.desktopOverride = { type: 'switch', label: 'Override live desktop append with the text below', default: false };
  }
  return settings;
}

async function buildPrompt(venclave, sections, options) {
  const skip = options && options.skip ? options.skip : new Set();
  const parts = [];
  for (const section of sections) {
    if (skip.has(section.id)) continue;
    if (!(await venclave.setting(section.id + 'On'))) continue;
    const text = await venclave.setting(section.id + 'Text');
    if (typeof text === 'string' && text.trim()) parts.push(text.trimEnd());
  }
  return parts.join('\n\n') + '\n';
}

module.exports = { SECTION_DEFS, parsePrompt, settingSpecs, buildPrompt };
