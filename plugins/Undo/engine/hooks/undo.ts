import type { Register } from 'claude-code'

export const register: Register = on => {
  let tool: string | undefined
  let run: ((query: string) => Promise<string>) | undefined
  on('session.start', async ($, e, next) => {
    const session = await $.session.id()
    const port = await $.env.get('VENCLAVE_UNDO_PORT'), token = await $.env.get('VENCLAVE_UNDO_TOKEN')
    if (!port || !/^\d{1,5}$/.test(port) || !token || !/^[a-f0-9]{64}$/.test(token)) return next(e)
    tool = (await $.tool.register({
      name: 'undo', isDeferred: false, isReadOnly: false,
      description: 'When the user asks to undo or you need to take back your own failed try, preview first, then repeat with apply:true. back counts requests with successful file edits in this chat (default 1: the latest such request). redo:true reverses the latest undo. Files only, not Bash or conversation. Read affected files again before editing.',
      inputSchema: { type: 'object', additionalProperties: false, properties: {
        back: { type: 'integer', minimum: 1 }, apply: { type: 'boolean' }, redo: { type: 'boolean' },
      } },
    })).tool
    run = async query => {
      const reply = await $.http.fetch(`http://127.0.0.1:${port}/undo?session=${encodeURIComponent(session)}&${query}`, {
        method: 'POST', headers: { authorization: `Bearer ${token}` }, timeoutMs: 30000, redirect: 'manual',
      }).catch(() => undefined)
      return reply?.ok ? reply.text : 'Undo unavailable. Check files before retrying.'
    }
    return next(e)
  }).catch(($, e, next) => next(e))
  on('tool.run', { tool: ['mcp__plugin_undo__undo', 'mcp__undo__undo'] }, async ($, call, next) => {
    if (!run || call.tool !== tool) return next(call)
    const { back = 1, apply = false, redo = false } = call
    if (typeof back !== 'number' || !Number.isSafeInteger(back) || back < 1 || typeof apply !== 'boolean' || typeof redo !== 'boolean') return { result: 'Invalid undo options.' }
    return { result: await run(`back=${back}&apply=${apply}&redo=${redo}`) }
  })
}
