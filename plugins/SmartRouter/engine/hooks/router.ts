import type { EngineInterface, Register } from 'claude-code'

const OWN = 'Make one known change yourself without asking: a handoff costs more. For anything bigger ask first; the answer can be this chat, then do it yourself.'
const RULE = OWN + ' Before choosing a helper, call who_should_do_it with the task size (toggle: one known change; small: one cause, a few steps; medium: several files; large: a new design or many callers) and job. Follow the user’s explicit AI choice first. Opus plans, decides and talks to the user. Split delegated work to the recommended size. If both subscriptions are near their limits, tell the user and wait. A paid helper requires an explicit user request or a SmartRouter recommendation enabled by the user.'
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
      name: 'who_should_do_it', description: RULE, isDeferred: false, isReadOnly: true,
      inputSchema: { type: 'object', additionalProperties: false, required: ['size', 'job'], properties: {
        size: { enum: ['toggle', 'small', 'medium', 'large'] }, job: { enum: ['read', 'code', 'review', 'plan'] },
      } },
    })).tool
    return next(e)
  }).catch(($, e, next) => next(e))
  on('prompt.context', async ($, e, next) => {
    // The file is there while SmartRouter is on. Asking the bridge would hold up messages, and one late answer would change the cached text.
    if (!tool || e.blocks.some(block => block.name === 'SmartRouter') || !await bridge($)) return next(e)
    return next({ ...e, blocks: [...e.blocks, {
    name: 'SmartRouter',
    text: `${OWN} Before selecting a helper, call ${tool} with task size and job. If deferred, use ToolSearch to load it. This comes before default agent habits, such as using coder for small code. An AI the user names or a user rule assigning a model to this kind of work takes precedence. Split delegated work to the recommended size. If both subscriptions are near their limits, tell the user and wait.`,
    }] })
  })
  on('tool.run', { tool: ['mcp__plugin_smart-router__who_should_do_it', 'mcp__smart-router__who_should_do_it'] }, async ($, e, next) => {
    if (e.tool !== tool) return next(e)
    const at = await bridge($)
    if (at) {
      const { size, job } = e
      if (typeof size !== 'string' || typeof job !== 'string') return { result: 'Supply a task size and job.' }
      const route = `/route?size=${encodeURIComponent(size)}&job=${encodeURIComponent(job)}`
      const answer = await ask($, at, route)
      if (answer?.ok) return { result: answer.text }
    }
    return { result: 'SmartRouter is unavailable; do not assume spare capacity or switch to a paid helper.' }
  })
}
