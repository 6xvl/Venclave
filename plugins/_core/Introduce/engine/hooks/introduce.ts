import type { Register } from 'claude-code'

export const register: Register = on => {
  let fresh = false
  let snapshot: Promise<string> | undefined
  on('session.start', ($, e, next) => {
    fresh = true
    snapshot = undefined
    return next(e)
  }).catch(($, e, next) => next(e))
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
