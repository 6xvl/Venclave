// Claude's own format. Only Claude is sure to know a note of the system's in the middle of the talk, so others get it as a user's.
const asUser = m => m.role !== 'system' ? m : { role: 'user', content: [{ type: 'text', text: `<system-reminder>\n${typeof m.content === 'string' ? m.content : m.content.map(b => b.text || '').join('\n')}\n</system-reminder>` }] };
module.exports = { asUser, ask: body => ({ ...body, messages: body.messages.map(asUser) }), answer: null };
