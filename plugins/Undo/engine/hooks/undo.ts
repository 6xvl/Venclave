import type { EngineInterface, Register } from 'claude-code'

// `found`: when the file was written that an edit met. `sure`: false for what works on in the background, where nobody sees when it writes.
type Tool = { from: number, to: number, sure: boolean, file?: string, found?: number, gone?: boolean, undo?: boolean }
type Turn = { at: number, cwd: string, ids: string[], tools: Tool[] }
const READS = /^(?!(?:Read|Glob|Grep|LS|LSP|WebFetch|WebSearch|ToolSearch|TodoWrite|Task(?:Create|Get|List|Update|Output))$)/

// Never awaited by a hook: a message does not wait for a picture.
async function tell($: EngineInterface, body: string) {
  try {
    const session = await $.session.id(), port = await $.env.get('VENCLAVE_UNDO_PORT'), token = await $.env.get('VENCLAVE_UNDO_TOKEN')
    if (!port || !/^\d{1,5}$/.test(port) || !token || !/^[a-f0-9]{64}$/.test(token)) return
    await $.http.fetch(`http://127.0.0.1:${port}/turn?session=${encodeURIComponent(session)}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body, timeoutMs: 5000, redirect: 'manual' })
  } catch {}
}

export const register: Register = on => {
  let tool: string | undefined
  let run: ((query: string) => Promise<string>) | undefined
  let turn: Turn | undefined
  const working = new Set<string>(), running = new Map<string, Tool>(), behind = new Map<string, number>()
  // One after the other: a begin that overtakes an end would lose the request.
  let told = Promise.resolve()
  const end = (to: number) => {
    if (!turn) return
    const { at, ids, tools } = turn
    for (const now of running.values()) tools.push({ ...now, to })
    for (const from of behind.values()) tools.push({ from: Math.max(from, at), to, sure: false })
    turn = undefined
    return { to, ids, tools }
  }

  on('session.start', async ($, e, next) => {
    const session = await $.session.id()
    const port = await $.env.get('VENCLAVE_UNDO_PORT'), token = await $.env.get('VENCLAVE_UNDO_TOKEN')
    if (!port || !/^\d{1,5}$/.test(port) || !token || !/^[a-f0-9]{64}$/.test(token)) return next(e)
    tool = (await $.tool.register({
      name: 'undo', isDeferred: false, isReadOnly: false,
      description: 'When the user asks to undo or you need to take back your own failed try, preview first, then repeat with apply:true. back counts requests in this chat that changed files, also by commands and helpers (default 1: the latest such request). files: only these, and also those the preview left because somebody else may have changed them; name such a file only when the user wants it. redo:true reverses the latest undo. Files only, not conversation. Read affected files again before editing.',
      inputSchema: { type: 'object', additionalProperties: false, properties: {
        back: { type: 'integer', minimum: 1 }, apply: { type: 'boolean' }, redo: { type: 'boolean' },
        files: { type: 'array', items: { type: 'string' }, maxItems: 50 },
      } },
    })).tool
    run = async query => {
      const reply = await $.http.fetch(`http://127.0.0.1:${port}/undo?session=${encodeURIComponent(session)}&${query}`, {
        method: 'POST', headers: { authorization: `Bearer ${token}` }, timeoutMs: 120000, redirect: 'manual',
      }).catch(() => undefined)
      return reply?.ok ? reply.text : 'Undo unavailable. Check files before retrying.'
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    const at = Date.now()
    working.add(e.agentId ?? '')
    if (e.agentId !== undefined && turn) return next(e)
    for (const id of behind.keys()) if (e.text.includes(id)) behind.delete(id)   // the notice that it is done
    const ended = end(at), cwd = await $.session.cwd()
    turn = { at, cwd, ids: [], tools: [] }
    told = told.then(() => tell($, JSON.stringify({ end: ended, begin: { at, cwd } })))
    return next(e)
  })

  on('turn.complete', ($, e, next) => {
    working.delete(e.agentId ?? '')
    const ended = working.size ? undefined : end(Date.now())
    if (ended) told = told.then(() => tell($, JSON.stringify({ end: ended })))
    return next(e)
  })

  // When each tool ran says later who changed a file.
  on('tool.run', { tool: READS }, async ($, e, next) => {
    if (e.tool === tool) {
      const from = Date.now()
      turn?.ids.push(e.tool_use_id)
      // An edit after it meets what it wrote: that is no stranger's.
      try { return await next(e) } finally { turn?.tools.push({ from, to: Date.now(), sure: true, undo: true }) }
    }
    const id = e.tool_use_id, call = e as unknown as Record<string, unknown>, from = Date.now(), kind: string = e.tool
    const file = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Delete'].includes(kind) ? call.file_path ?? call.notebook_path : undefined
    const now: Tool = { from, to: from, sure: true }
    if (typeof file === 'string') {
      now.file = file
      if (kind === 'Delete') now.gone = true
      try { now.found = (await $.fs.stat(file)).mtimeMs } catch {}
    }
    if (e.agentId === undefined) turn?.ids.push(id)
    // A helper of another AI works in a program of its own, so its tools are not seen here.
    const away = kind === 'Agent' && String(call.subagent_type).startsWith('providers:')
    if (kind !== 'Agent') running.set(id, now)
    else if (away) behind.set(id, from)
    let more = false, reads = false
    try {
      const done = await next(e), result = done.result as { backgroundTaskId?: string, isAsync?: boolean } | undefined
      more = !!result?.backgroundTaskId || !!result?.isAsync
      reads = !!done.isReadOnly
      return done
    } finally {
      const to = Date.now()
      running.delete(id)
      if (kind !== 'Agent') { if (!reads || more) turn?.tools.push({ ...now, to }) }
      else if (away && !more) turn?.tools.push({ from, to, sure: false })
      if (more && kind !== 'Agent') behind.set(id, to)
      else if (!more) behind.delete(id)
    }
  })

  on('tool.run', { tool: ['mcp__plugin_undo__undo', 'mcp__undo__undo'] }, async ($, call, next) => {
    if (!run || call.tool !== tool) return next(call)
    const { back = 1, apply = false, redo = false, files = [] } = call
    if (typeof back !== 'number' || !Number.isSafeInteger(back) || back < 1 || typeof apply !== 'boolean' || typeof redo !== 'boolean' ||
        !Array.isArray(files) || !files.every(file => typeof file === 'string')) return { result: 'Invalid undo options.' }
    // What this request did up to now can go back too.
    if (turn) {
      const at = Date.now(), { cwd } = turn, ended = end(at)
      turn = { at, cwd, ids: [], tools: [] }
      await (told = told.then(() => tell($, JSON.stringify({ end: ended, begin: { at, cwd } }))))
    }
    return { result: await run(`back=${back}&apply=${apply}&redo=${redo}${files.map(file => `&file=${encodeURIComponent(file)}`).join('')}`) }
  })
}
