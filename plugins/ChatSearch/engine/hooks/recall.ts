import type { Register } from 'claude-code'

type Result = string | ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[]

const unavailable = 'Recall is unavailable; read the file or run the command again.'
export const register: Register = on => {
  let tool: string | undefined
  let lookup: ((id: string, from: unknown, lines: unknown, part: unknown) => Promise<Result>) | undefined
  on('session.start', async ($, e, next) => {
    const port = await $.env.get('VENCLAVE_RECALL_PORT'), token = await $.env.get('VENCLAVE_RECALL_TOKEN')
    const session = await $.session.id()
    if (!port || !/^\d{1,5}$/.test(port) || !token || !/^[a-f0-9]{64}$/.test(token)) return next(e)
    const ask = (route: string, query = '') => $.http.fetch(`http://127.0.0.1:${port}/${route}?session=${encodeURIComponent(session)}${query}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}` }, timeoutMs: route === 'ready' ? 500 : 6000, redirect: 'manual',
    }).catch(() => undefined)
    if (!(await ask('ready'))?.ok) return next(e)
    tool = (await $.tool.register({
      name: 'recall', description: 'Recover a previous tool result from this chat.', isDeferred: false, isReadOnly: true,
      inputSchema: { type: 'object', additionalProperties: false, required: ['id'], properties: {
        id: { type: 'string' }, from: { type: 'integer', minimum: 1 }, lines: { type: 'integer', minimum: 1 }, part: { type: 'integer', minimum: 1 },
      } },
    })).tool
    lookup = async (id, from, lines, part) => {
      const reply = await ask('recall', `&id=${encodeURIComponent(id)}${from === undefined ? '' : `&from=${from}`}${lines === undefined ? '' : `&lines=${lines}`}${part === undefined ? '' : `&part=${part}`}`)
      return reply?.ok ? JSON.parse(reply.text) as Result : unavailable
    }
    return next(e)
  }).catch(($, e, next) => next(e))
  on('tool.run', { tool: ['mcp__plugin_recall__recall', 'mcp__recall__recall'] }, async ($, call, next) => {
    if (!lookup || call.tool !== tool) return next(call)
    const { id, from, lines, part } = call
    if (typeof id !== 'string') return { result: 'Supply the tool output ID shown in the chat.' }
    if ([from, lines, part].some(n => n !== undefined && (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1))) return { result: 'Supply positive line numbers.' }
    return { result: await lookup(id, from, lines, part) }
  })
}
