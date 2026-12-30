import type { Register } from 'claude-code'

async function bridge($, route: string, input, mode: string) {
  const { port, token } = JSON.parse(await $.fs.read(`${$.plugin.root}/bridge.json`))
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[a-f0-9]{64}$/.test(token)) return
  const response = await $.http.fetch(`http://127.0.0.1:${port}/${route}?input=${encodeURIComponent(JSON.stringify(input))}&mode=${encodeURIComponent(mode)}`, {
    method: 'POST', headers: { authorization: `Bearer ${token}` }, timeoutMs: 21000, redirect: 'manual',
  })
  if (response.ok) return response.text
}

export const register: Register = on => {
  let tool: string | undefined
  on('session.start', async ($, e, next) => {
    tool = (await $.tool.register({
      name: 'bots', isDeferred: false, isReadOnly: false,
      description: 'Lasting AI helpers of the person, with a role, a memory and jobs of their own, by hand, on a schedule or on GitHub news. Run one when its role fits the person’s request. Use followUp only to continue that bot’s last job. Use show with the bot name for the result. Remove bots on the Bots page.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['do'], properties: {
        do: { enum: ['list', 'on', 'off', 'look', 'run', 'add', 'change', 'show', 'accept', 'handover'] },
        may: { enum: ['', 'default', 'acceptEdits', 'auto', 'bypassPermissions'] }, place: { type: 'string' },
        job: { type: 'string', maxLength: 2000 }, model: { type: 'string' }, effort: { type: 'string' },
        folders: { type: 'array', maxItems: 10, items: { type: 'string' } }, code: { type: 'array', items: { type: 'string' } }, mine: { type: 'boolean' }, perDay: { type: 'integer' }, answers: { enum: ['short', 'detailed'] }, who: { type: 'string' }, followUp: { type: 'boolean' },
        wakes: { type: 'string', maxLength: 100, pattern: '^[A-Za-z0-9_-]*$' }, bot: { type: 'string' }, to: { type: 'string' }, why: { type: 'string', maxLength: 4000 }, done: { type: 'string', maxLength: 4000 }, proof: { type: 'string', maxLength: 4000 }, needed: { type: 'string', maxLength: 4000 }, name: { type: 'string' },
        skip: { type: 'array', maxItems: 50, items: { type: 'string' } }, watch: { type: 'array', maxItems: 20, items: { type: 'string' } }, projects: { type: 'array', maxItems: 20, items: { type: 'string' } }, minutes: { type: 'number' }, every: { type: 'number' },
      } },
    })).tool
    return next(e)
  }).catch(($, e, next) => next(e))
  on('tool.run', { tool: ['mcp__plugin_bots__bots', 'mcp__bots__bots'] }, async ($, e, next) => {
    if (!tool || e.tool !== tool) return next(e)
    try {
      let mode = ''
      try {
        const value = (await $.state.get({ plugin: 'engine', key: 'mode' })).value
        if (typeof value === 'string') mode = value
      } catch {}
      const answer = await bridge($, 'bots', { may: e.may, place: e.place, folders: e.folders, to: e.to, why: e.why, done: e.done, proof: e.proof, needed: e.needed, do: e.do, bot: e.bot, name: e.name, projects: e.projects, watch: e.watch, skip: e.skip, minutes: e.minutes,
        every: e.every, job: e.job, model: e.model, effort: e.effort, who: e.who, code: e.code, mine: e.mine, perDay: e.perDay, answers: e.answers, wakes: e.wakes, followUp: e.followUp }, mode)
      if (answer !== undefined) return { result: answer }
    } catch {}
    return { result: 'The Bots plugin is off.' }
  })
}
