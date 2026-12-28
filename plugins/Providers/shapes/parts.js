// What OpenAI's two formats have in common.
const crypto = require('crypto');

const LONGEST = 64;   // a tool name may not be longer there
const short = name => name.length <= LONGEST ? name : name.slice(0, LONGEST - 9) + '_' + crypto.createHash('sha1').update(name).digest('hex').slice(0, 8);
const list = content => typeof content === 'string' ? [{ type: 'text', text: content }] : content || [];
const begin = model => ({ type: 'message_start', message: { id: 'msg_' + crypto.randomUUID(), type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } } });

module.exports = { short, list, begin };
