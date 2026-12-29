// Full texts that Providers cut short for a chat, by id. ChatSearch hands them out when the AI asks; never those of another chat.
const recallId = /^toolu_ven_catalog_[a-f0-9]{32}_\d+$/;
const toolId = /^toolu_ven_tool_[\w-]{1,185}$/;
const sessions = globalThis[Symbol.for('venclave.Providers.catalog')] ||= new Map();
function remember(session, entries) {
  if (!entries.length) return;
  let catalog = sessions.get(session);
  if (!catalog) sessions.set(session, catalog = new Map());
  for (const [id, line] of entries) catalog.set(id, line);
}
const lookup = (session, id) => sessions.get(session)?.get(id) ?? null;
module.exports = { recallId, toolId, remember, lookup };
