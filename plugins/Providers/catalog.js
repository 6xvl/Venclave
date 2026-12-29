const { createHash } = require('node:crypto');
const { tokens } = require('./view');

const headings = new Map([
  ['The following skills are available for use with the Skill tool:', 'Skill'],
  ['The following agents are available for use with the Agent tool:', 'Agent'],
  ['Available agent types:', 'Agent'],
]);
const recallName = /^mcp__(?:plugin_)?recall__recall$/;
const recallId = /^toolu_ven_catalog_[a-f0-9]{32}_\d+$/;
// Only parse standalone, homogeneous catalogs. Rules, tool schemas, MCP instructions,
// mixed reminders and unrecognized list formats are not catalog metadata.
function compact(ask) {
  const tool = ask.tools?.find(t => recallName.test(t.name));
  if (!tool) return { ask, entries: [] };
  const entries = [];
  const messages = ask.messages.map(message => {
    if (message.role !== 'user' || !Array.isArray(message.content)) return message;
    const content = message.content.map(block => {
      if (block.type !== 'text' || typeof block.text !== 'string') return block;
      const match = /^<system-reminder>\r?\n([^\r\n]+)\r?\n\r?\n([^<>]+)\r?\n<\/system-reminder>$/.exec(block.text);
      const kind = match && headings.get(match[1]);
      if (!kind || !ask.tools.some(t => t.name === kind)) return block;
      const lines = match[2].split(/\r?\n/);
      const parsed = lines.map(line => /^- ([\w.:-]+): (\S.*)$/.exec(line));
      if (!parsed.every(Boolean)) return block;
      const id = createHash('sha256').update(block.text).digest('hex').slice(0, 32);
      const omitted = [];
      const rows = parsed.map(([, name, description], i) => {
        // Keep instruction-like descriptions inline; only abbreviate descriptive prose.
        if (/\b(?:must|never|always|only|before|after|required|permission|safety|security|do not|don't|cannot|should|unless|avoid|without|ensure|first)\b/i.test(description)) return lines[i];
        const short = /^(.{1,100}?[.!?])(?:\s|$)/.exec(description)?.[1];
        if (!short || description.length - short.length < 100) return lines[i];
        omitted.push([`toolu_ven_catalog_${id}_${i + 1}`, lines[i]]);
        return `- ${name}: ${short} [${i + 1}]`;
      });
      if (!omitted.length) return block;
      const text = `<system-reminder>\n${match[1]}\n\n${rows.join('\n')}\nFor the full entry, call ${tool.name} with id toolu_ven_catalog_${id}_ followed by the number in brackets.\n</system-reminder>`;
      if (tokens(text) >= tokens(block.text)) return block;
      entries.push(...omitted);
      return { ...block, text };
    });
    return { ...message, content };
  });
  return { ask: { ...ask, messages }, entries };
}

// Shared with the authenticated recall endpoint in the desktop process; the view worker
// returns additions alongside the prepared request. Never look in another session.
const sessions = globalThis[Symbol.for('venclave.Providers.catalog')] ||= new Map();
function remember(session, entries) {
  if (!entries.length) return;
  let catalog = sessions.get(session);
  if (!catalog) sessions.set(session, catalog = new Map());
  for (const [id, line] of entries) catalog.set(id, line);
}
const lookup = (session, id) => sessions.get(session)?.get(id) ?? null;
module.exports = { compact, remember, lookup, recallId, recallName };
