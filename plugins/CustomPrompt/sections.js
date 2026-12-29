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

function parsePrompt(text) {
  const source = text.replace(/\r\n/g, '\n');
  const starts = SECTION_DEFS.map((def) => def.marker ? source.indexOf(def.marker) : 0);
  const sections = [];
  for (let i = 0; i < SECTION_DEFS.length; i++) {
    const start = starts[i];
    if (start < 0) continue;
    let end = source.length;
    for (let j = i + 1; j < SECTION_DEFS.length; j++) {
      if (starts[j] > start) { end = starts[j]; break; }
    }
    const body = source.slice(start, end).trimEnd();
    if (body) sections.push({ ...SECTION_DEFS[i], text: body });
  }
  return sections;
}

function settingSpecs(sections) {
  const settings = {};
  for (const section of sections) {
    settings[section.id + 'On'] = { type: 'switch', label: section.label, default: true };
    settings[section.id + 'Text'] = { type: 'text', label: section.label + ' text', default: section.text };
  }
  if (settings.desktopOn) {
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
