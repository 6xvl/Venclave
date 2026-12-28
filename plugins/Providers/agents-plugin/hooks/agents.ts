// Agents of other providers in a chat with Claude. The Agent tool starts one like any other. What would be its request to
// Claude goes to that provider instead, and all else stays Claude Code's: tools, permissions, what the person sees.
// A second Claude Code does the whole task where that can't be: for a model with little room, for what the person says to
// one of ours alone, and should Claude Code ever stop to show its requests here.
import type { EngineInterface, Register, TurnStepChunk } from 'claude-code'

type Provider = { name: string; calls: string[]; model: string | null; models: string[]; env: Record<string, string>; args: string[]; native?: boolean; gone?: string }
type Line = { type: string; subtype?: string; session_id?: string; is_error?: boolean; result?: string; usage?: Record<string, number>; message?: { content: Block[] } }
type Block = { type: string; text?: string; name?: string; input?: Record<string, unknown> }

const MINE = 'providers:'
const ASKS = '/v1/messages'
const REMINDERS = /^\s*(?:<system-reminder>[\s\S]*?<\/system-reminder>\s*)+/
const EARLIER = 60_000 // characters of the talk so far that a new second Claude Code is given
const ROW = 9_000 // characters; a phone gets 10,000 of a row
const NONE = 'no model runs on this PC now. You can start one in ZLlama or Ollama.'
const PICK = /^\s*model:\s*(\S+)\s*\n?/i
const NOTHING = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

const kinds = new Map<string, string>() // agent id: provider, or nothing for one of Claude's
const models = new Map<string, string>() // agent id: the model it works with
const parents = new Map<string, string>() // agent id: the one of ours that started it
const routed = new Map<string, Provider>() // model: whose it is
let shown = false // whether Claude Code shows its requests here; the chat's own come before those of any agent
const LOGIN = /^(authorization|x-api-key|cookie|proxy-authorization)$/i
const chats = new Map<string, string>() // agent id: the chat of its second Claude Code, for a later message
const BY_PERSON = ['composer', 'bridge', 'sdk', 'unclassified']
let mode = 'default' // what the person chose for this chat; the second Claude Code gets the same

async function providers($: EngineInterface): Promise<Record<string, Provider>> {
  return JSON.parse(await $.fs.read(`${$.plugin.root}/providers.json`))
}

const MAYBE = /^\s*(?:@"[^"\n]*"\s*)*@[a-z]/i // what could be for one of ours, when it can't be found out

/** Who a message of the person's is for, if it starts with the name of one of ours, like "@qwen look at this" or "@Qwen4 ...". */
async function calledIn($: EngineInterface, text: string): Promise<{ name: string; id: string; at?: Provider; text: string; files: boolean } | undefined> {
  const own = text.replace(REMINDERS, '')
  if (!MAYBE.test(own)) return undefined
  const { names, call, files } = JSON.parse(await $.fs.read(`${$.plugin.root}/called.json`)) as { names: Record<string, string>; call: string; files: string }
  const bare = own.replace(new RegExp(files), '') // the app puts attached files in front, like @"C:/a.txt"
  const all = await providers($)
  const ids = { ...Object.fromEntries(Object.entries(all).flatMap(([id, p]) => p.calls.map(c => [c, id]))), ...names }
  const [, name, rest] = new RegExp(call.replace('NAMES', Object.keys(ids).sort((a, b) => b.length - a.length).join('|')), 'i').exec(bare) ?? []
  if (!name) return undefined
  const id = ids[name.toLowerCase()]!
  return { name, id, at: all[id], text: rest!.trim(), files: bare !== own }
}

/** What was said to the agent and by it, without what Claude Code puts in front of a message for Claude. */
async function talk($: EngineInterface, agentId: string): Promise<{ role: string; text: string }[]> {
  const said = await $.session.messages({ agentId, as: 'api' })
  if (!Array.isArray(said)) throw new Error(said.deny)
  return said.map(m => {
    const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content as Block[])
    const all = blocks.map(b => b.text ?? '')
    const own = all.map(t => t.replace(REMINDERS, '')).join('\n').trim()
    return { role: m.role, text: own || all.join('\n').trim() }
  }).filter(m => m.text)
}

/** The newest message, with the talk before it when the second Claude Code doesn't know that, and the model asked for last. */
function task(said: { role: string; text: string }[], models: string[], known: boolean): { text: string; picked?: string } {
  const at = said.findLastIndex(m => m.role === 'user')
  if (at < 0) throw new Error('it was given no task')
  const pickOf = (text: string) => { const id = PICK.exec(text)?.[1]; return id && models.includes(id) ? id : undefined }
  const picked = said.filter(m => m.role === 'user').map(m => pickOf(m.text)).filter(Boolean).at(-1)
  const own = said[at]!.text, text = pickOf(own) ? own.replace(PICK, '') : own
  const before = known ? '' : said.slice(0, at).map(m => `${m.role === 'user' ? 'Task' : 'You'}: ${m.text}`).join('\n\n').slice(-EARLIER)
  return { text: before ? `What was said before:\n\n${before}\n\nNow: ${text}` : text, picked }
}

/** Whether this is a request of Claude Code's own to a model. */
const forModel = (origin: { plugin?: string }, url: string) => origin.plugin === 'engine' && url.includes(ASKS)

/** The provider of an agent. What one of ours starts works for the same provider and with its model, so nothing of it is Claude's. */
async function kindOf($: EngineInterface, agentId: string): Promise<string> {
  const known = kinds.get(agentId)
  if (known !== undefined) return known
  const me = (await $.agent.list()).find(a => a.id === agentId)
  if (!me) return ''
  const own = me.type.startsWith(MINE)
  const kind = own ? me.type.slice(MINE.length) : me.parentId ? await kindOf($, me.parentId) : ''
  if (!own && kind) parents.set(agentId, me.parentId!)
  kinds.set(agentId, kind)
  return kind
}

/** The model an agent works with: the one its task names, that of the agent it helps, or its provider's main one. */
async function modelOf($: EngineInterface, agentId: string, at: Provider, look: boolean): Promise<string> {
  let model = look ? undefined : models.get(agentId)
  if (!model) model = task(await talk($, agentId), at.models, true).picked ?? models.get(parents.get(agentId) ?? '') ?? at.model ?? undefined
  if (!model) throw new Error(NONE)
  models.set(agentId, model)
  routed.set(model, at)
  return model
}

/** What a tool was called with, in a few words. */
function brief({ name, input = {} }: Block): string {
  const about = input.description ?? input.file_path ?? input.pattern ?? input.command ?? input.query ?? input.url ?? ''
  return `${name} ${String(about).split('\n')[0]?.slice(0, 120)}`.trim()
}

export const register: Register = on => {
  // Tells the app that this chat has what is below, so that it can offer these names there.
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.fs.write(`${$.plugin.root}/../ProvidersChats/${await $.session.id()}`, '').catch(() => undefined)
    return started
  })

  // What the person says to one of ours goes to it alone: Claude gets neither that nor the answer, now or later.
  on('prompt.submit', async ($, e, next) => {
    const call = e.command || !BY_PERSON.includes(e.origin.kind) ? undefined : await calledIn($, e.text)
    if (!call) return next(e)
    const { at } = call
    if (at?.gone) return { drop: `${at.gone} Nothing was sent, also not to Claude.` }
    if (!at) return { drop: `@${call.name} can't be reached now. Nothing was sent, also not to Claude.` }
    if (e.attachments?.length || call.files) return { drop: `${at.name} can't get pictures or files this way. Nothing was sent, also not to Claude.` }
    if (!call.text) return { drop: `Write your message after the name. Nothing was sent.` }
    const now = (await $.state.get({ plugin: 'engine', key: 'mode' })).value
    // Not awaited: it goes on after the message was taken, and Claude can be used meanwhile.
    $.clock.after(0, () => answer($, call.id, at, call.text, now ?? 'default'))
    return { drop: `Only ${at.name} gets this message. The answer comes here.` }
  }).catch(($, e, next) => (!next.called && !e.command && MAYBE.test(e.text.replace(REMINDERS, '')) ? { drop: `This could not be handed over and was not sent to Claude: ${next.error}` } : next(e)))

  on('agent.spawn', async ($, e, next) => {
    mode = e.permissionMode ?? 'default'
    return next(e)
  })

  // Every request to a model comes by here. One for a model of ours goes to its provider, without Claude's login.
  on('http.fetch', async ($, e, next) => {
    if (!forModel(next.origin, e.url)) return next(e)
    shown = true
    if (!routed.size || typeof e.init?.body !== 'string') return next(e)
    const at = routed.get(JSON.parse(e.init.body).model)
    if (!at) return next(e)
    const headers = Object.fromEntries(Object.entries(e.init.headers ?? {}).filter(([k]) => !LOGIN.test(k)))
    headers.authorization = `Bearer ${at.env.ANTHROPIC_AUTH_TOKEN}`
    return next({ ...e, url: at.env.ANTHROPIC_BASE_URL + e.url.slice(e.url.indexOf(ASKS)), init: { ...e.init, compress: undefined, headers } })
  }).catch(($, e, next) => (forModel(next.origin, e.url) && routed.size && !next.called ? { deny: `This request could not be sent on: ${next.error}` } : next(e)))

  on('turn.step', async function* ($, e, next) {
    const kind = e.agentId && (await kindOf($, e.agentId))
    if (!e.agentId || !kind) return yield* next(e)

    let said: string
    let usage = { ...NOTHING, model: kind }
    try {
      const at = (await providers($))[kind]
      if (at?.gone) throw new Error(at.gone)
      if (at?.native && shown) return yield* next({ ...e, model: await modelOf($, e.agentId, at, e.index === 0) })
      const done = yield* work($, e.agentId, kind, e.effort)
      said = done.said
      usage = done.usage
    } catch (error) {
      // Without this the engine would ask Claude instead, and its answer would pass for the other model's.
      said = `${kind} could not do it: ${(error as Error).message}`
    }
    yield { kind: 'text', index: 1, text: said }
    yield { kind: 'stop', stopReason: 'end_turn', usage }
    return { turnId: e.turnId, index: e.index, answer: said, toolUses: [], stopReason: 'end_turn', usage }
  })
}

const waiting = new Map<string, Promise<void>>() // provider: what it still has to answer, one after the other

/** Has a provider answer the person, as a row only they see. It remembers what they said to it before in this chat. */
function answer($: EngineInterface, id: string, at: Provider, text: string, permission: string): Promise<void> {
  const mine = (waiting.get(id) ?? Promise.resolve()).then(async () => {
    let said: string
    try {
      const model = at.model
      if (!model) throw new Error(NONE)
      const steps = run($, `@${id}`, { ...at, env: { ...at.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' } }, { text, model, permission })
      let step = await steps.next()
      while (!step.done) step = await steps.next()
      said = step.value.said
    } catch (error) {
      said = `could not answer: ${(error as Error).message}`
    }
    for (let from = 0; from < said.length; from += ROW) $.ui.log(`${from ? '' : `${at.name}: `}${said.slice(from, from + ROW)}`)
  })
  waiting.set(id, mine)
  return mine
}

/** Does what an agent was asked. */
async function* work($: EngineInterface, agentId: string, kind: string, effort: string | number | undefined): AsyncGenerator<TurnStepChunk, Done> {
  const at = (await providers($))[kind]!
  const before = chats.has(agentId)
  const { text, picked } = task(await talk($, agentId), at.models, before)
  const model = picked ?? at.model
  if (!model) throw new Error(NONE)
  return yield* run($, agentId, at, { text, model, permission: mode, effort })
}

type Done = { said: string; usage: typeof NOTHING & { model: string } }

/** Runs the second Claude Code to its end and shows on the way what it does. `key` is whose talk it goes on with. */
async function* run($: EngineInterface, key: string, at: Provider, { text, model, permission, effort }: { text: string; model: string; permission: string; effort?: string | number }): AsyncGenerator<TurnStepChunk, Done> {
  const before = chats.get(key)
  const child = $.process.spawn({
    argv: [
      (await $.env.get('VENCLAVE_ENGINE')) ?? 'claude', '-p', '--output-format', 'stream-json', '--verbose', '--model', model, '--permission-mode', permission,
      ...(effort ? ['--effort', String(effort)] : []), ...(before ? ['--resume', before] : []), ...at.args,
    ],
    env: { ...at.env, ANTHROPIC_DEFAULT_OPUS_MODEL: model, ANTHROPIC_DEFAULT_SONNET_MODEL: model, ANTHROPIC_DEFAULT_FABLE_MODEL: model },
    input: text,
  })

  let left = ''
  let errors = ''
  let end: Line | undefined
  for await (const piece of child) {
    if (piece.stream === 'stderr') {
      errors = (errors + piece.text).slice(-2000)
      continue
    }
    const lines = (left + piece.text).split('\n')
    left = lines.pop() ?? ''
    for (const raw of lines) {
      if (!raw.startsWith('{')) continue
      const line = JSON.parse(raw) as Line
      if (line.session_id) chats.set(key, line.session_id)
      if (line.type === 'result') end = line
      // What it does on the way is shown as its thinking; only the result is its answer.
      for (const b of line.type === 'assistant' ? (line.message?.content ?? []) : []) {
        if (b.type === 'tool_use') yield { kind: 'thinking', index: 0, text: `${brief(b)}\n` }
      }
    }
  }

  const failed = !end || end.is_error
  const answer = end?.result || errors.trim() || 'it ended without an answer'
  const said = failed ? `${at.name} could not do it: ${answer}` : answer
  const usage = { ...NOTHING, ...pickUsage(end?.usage), model }
  return { said, usage }
}

function pickUsage(usage: Record<string, number> = {}) {
  return Object.fromEntries(Object.keys(NOTHING).filter(k => typeof usage[k] === 'number').map(k => [k, usage[k]]))
}
