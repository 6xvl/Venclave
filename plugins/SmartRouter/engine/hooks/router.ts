import type { EngineInterface, Register } from 'claude-code'

const OWN = 'Make one known change yourself without asking: a handoff costs more. For anything bigger ask first; the answer can be this chat, then do it yourself.'
const RULE = 'Route by size (toggle: one known change; small: a few steps; medium: several files; large: a design or many callers), job and optional kind. For a change in code, first find which names it touches and give them with the folder: the files that use them are counted, and the size grows when it is more than it sounds. Set failed when the last try at this same work failed or had to be corrected, so a stronger one gets it; any other follow-up goes to the helper that already knows the work. Follow the recommended work size or wait when told. Use a paid helper only on request or an enabled recommendation. After work, use how_it_went once with its routing ID and actual outcome.'
const bridge = async ($: EngineInterface) => {
  try {
    const { port, token } = JSON.parse(await $.fs.read(`${$.plugin.root}/bridge.json`))
    if (Number.isInteger(port) && port > 0 && port <= 65535 && typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)) return { port, token }
  } catch {}
}

const ask = ($: EngineInterface, at: { port: number; token: string }, route: string) =>
  $.http.fetch(`http://127.0.0.1:${at.port}${route}`, { method: 'POST', headers: { authorization: `Bearer ${at.token}` }, timeoutMs: route === '/ready' ? 500 : 4500, redirect: 'manual' }).catch(() => undefined)

export const register: Register = on => {
  let tool: string | undefined
  on('session.start', async ($, e, next) => {
    const at = await bridge($)
    if (at && (await ask($, at, '/ready'))?.ok) tool = (await $.tool.register({
      name: 'who_should_do_it', description: RULE, isDeferred: false, isReadOnly: false,
      inputSchema: { type: 'object', additionalProperties: false, required: ['size'], properties: {
        action: { enum: ['route', 'how_it_went'] }, id: { type: 'string' },
        size: { enum: ['toggle', 'small', 'medium', 'large'] }, job: { enum: ['read', 'code', 'review', 'plan'] },
        kind: { enum: ['ui', 'code', 'debug', 'review', 'research', 'writing', 'plan'] },
        ai: { enum: ['claude', 'codex'] }, folder: { type: 'string', description: 'Full path of the project the change is in.' },
        names: { type: 'array', maxItems: 5, items: { type: 'string', minLength: 3, maxLength: 80 }, description: 'Distinct names in the code the change touches (function, setting, file), no everyday words.' },
        failed: { type: 'boolean', description: 'The last try at this same work failed or had to be corrected.' },
        outcome: { enum: ['first_time', 'after_correction', 'failed'], description: 'Right the first time, right after a correction, or failed.' },
      } },
    })).tool
    return next(e)
  }).catch(($, e, next) => next(e))
  on('prompt.context', async ($, e, next) => {
    // The file is there while SmartRouter is on. Asking the bridge would hold up messages, and one late answer would change the cached text.
    if (!tool || e.blocks.some(block => block.name === 'SmartRouter') || !await bridge($)) return next(e)
    return next({ ...e, blocks: [...e.blocks, {
    name: 'SmartRouter',
    text: `${OWN} Before selecting a helper, call ${tool} with task size, job and kind when known. Use ToolSearch if deferred. An explicit AI choice takes precedence over routing and default agent habits.`,
    }] })
  })
  on('tool.run', { tool: ['mcp__plugin_smart-router__who_should_do_it', 'mcp__smart-router__who_should_do_it'] }, async ($, e, next) => {
    if (e.tool !== tool) return next(e)
    const at = await bridge($)
    if (at) {
      const { action, size, job, kind, ai, outcome, id, folder, names, failed } = e
      if (typeof size !== 'string') return { result: 'Supply a task size.' }
      let route: string
      if (action === 'how_it_went') {
        if (typeof id !== 'string' || typeof ai !== 'string' || typeof kind !== 'string' || typeof outcome !== 'string') return { result: 'Supply the routing ID, AI, kind and outcome.' }
        route = `/how_it_went?${new URLSearchParams({ id, ai, kind, size, outcome })}`
      } else {
        if (typeof job !== 'string') return { result: 'Supply a job.' }
        let session: string | undefined
        try { session = await $.session.id() } catch {}
        const asked = new URLSearchParams({ size, job, ...(typeof kind === 'string' ? { kind } : {}), ...(session ? { session } : {}), ...(typeof folder === 'string' ? { folder } : {}), ...(failed === true ? { failed: 'true' } : {}) })
        for (const name of Array.isArray(names) ? names : []) asked.append('names', String(name))
        route = `/route?${asked}`
      }
      const answer = await ask($, at, route)
      if (answer?.ok) return { result: answer.text }
    }
    return { result: 'SmartRouter is unavailable; do not assume spare capacity or switch to a paid helper.' }
  })
}
