import type { EngineInterface, Register } from 'claude-code'

type State = 'on' | 'off' | 'failed'
type Feature = { title: string, state: State, text: string }

function isState(value: unknown): value is State {
  return value === 'on' || value === 'off' || value === 'failed'
}

async function readObject($: EngineInterface, file: string) {
  try {
    const value = JSON.parse(await $.fs.read(file))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  } catch {}
}

async function changes($: EngineInterface, told: Map<string, Record<string, unknown>>) {
  const file = $.plugin.root + '/state.json'
  const raw = await readObject($, file)
  if (!raw || !Object.keys(raw).length) return
  const features = Object.entries(raw) as [string, Feature][]
  if (!features.every(([, feature]) => feature && isState(feature.state) && typeof feature.text === 'string' && typeof feature.title === 'string')) return
  const id = await $.session.id()
  if (!/^[a-z0-9_-]{1,100}$/i.test(id)) return
  const chat = `${$.plugin.root}/../IntroduceChats/${id}.json`
  const saved = told.has(id) ? undefined : await readObject($, chat)
  // From here to `told.set` nothing waits, so two messages at once can't both tell it.
  const before = told.get(id) ?? saved
  const now = Object.fromEntries(features.map(([name, feature]) => [name, feature.state]))
  const notes: string[] = []
  let changed = !before
  if (before) {
    for (const [name, { title, state, text }] of features) {
      const last = Object.hasOwn(before, name) ? before[name] : undefined
      if (last === state) continue
      changed = true
      if (!isState(last) && state !== 'on') continue
      const what = state === 'on' ? 'was turned on' : state === 'off' ? 'was turned off' : 'is on, but did not start'
      notes.push('Venclave: ' + title + ' ' + what + '.' + (text ? '\n' + text : ''))
    }
    for (const [name, state] of Object.entries(before)) {
      if (Object.hasOwn(now, name)) continue
      changed = true
      // A part, like Bots/crews, goes with its plugin, which says it already.
      if (state === 'on' && !name.includes('/')) notes.push('Venclave: ' + name + ' was turned off.')
    }
  }
  if (!changed) return
  told.set(id, now)
  const undo = () => { if (told.get(id) === now) before ? told.set(id, before) : told.delete(id) }
  return { chat, now, undo, note: notes.join('\n\n') }
}

export const register: Register = on => {
  let fresh = false
  let snapshot: Promise<string> | undefined
  // What a chat was told, by its id. The file is for the time after a restart.
  const told = new Map<string, Record<string, unknown>>()
  on('session.start', ($, e, next) => {
    fresh = true
    snapshot = undefined
    return next(e)
  }).catch(($, e, next) => next(e))
  on('prompt.submit', async ($, e, next) => {
    if (e.command) return next(e)
    const update = await changes($, told).catch(() => undefined)
    if (!update) return next(e)
    let entered = false
    try {
      const result = await next(update.note ? { ...e, context: [...(e.context ?? []), update.note] } : e)
      entered = result.drop === undefined
      if (entered) await $.fs.write(update.chat, JSON.stringify(update.now)).catch(() => undefined)
      return result
    } finally { if (!entered) update.undo() }
  })
  on('prompt.context', async ($, e, next) => {
    // An engine already running keeps its old prompt so it does not have to read the chat again.
    if (!fresh) return next(e)
    snapshot ??= (async () => {
      try { return (await $.fs.read(`${$.plugin.root}/tell.txt`)).trim() }
      catch { return '' }
    })()
    const text = await snapshot
    if (!text || e.blocks.some(block => block.name === 'Venclave')) return next(e)
    return next({ ...e, blocks: [...e.blocks, { name: 'Venclave', text }] })
  }).catch(($, e, next) => next(e))
}
