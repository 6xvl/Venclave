// In a chat on a further Claude account the phone is still on the first one, and a file can't be uploaded with this chat's
// login: the server says 403. Only for that, Venclave is asked to have the app upload it. Every other no, like one for privacy,
// stays a no, and what fails again stays as it was. Files from the phone are the same the other way round.
import type { EngineInterface, Register } from 'claude-code'

const WAIT = 25_000 // milliseconds for all files of one call; Claude Code gives a hook 30 seconds
const REFUSED = 'upload failed: server returned 403'
type Sent = { path: string; file_uuid?: string; upload_error?: string; upload_error_code?: string }

const isOurs = (file: Sent) => !file.file_uuid && file.upload_error === REFUSED

// Only in front of the message, where Claude Code puts it: the same words further on are the person's own.
const LOST = /^((?:@"[^"\n]*"\s+)*)\[(?:(\d+) (?:of \d+ )?)?attachments? did not arrive\]\s*(\[A file could not be downloaded: HTTP 403\]\s*)?/

const ask = async ($: EngineInterface, route: string, more: Record<string, string>, timeoutMs: number): Promise<string | undefined> => {
  try {
    const { port, token } = JSON.parse(await $.fs.read(`${$.plugin.root}/bridge.json`))
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[a-f0-9]{64}$/.test(token)) return
    const { ok, text } = await $.http.fetch(`http://127.0.0.1:${port}/${route}?${new URLSearchParams({ session: await $.session.id(), ...more })}`,
      { method: 'POST', headers: { authorization: `Bearer ${token}` }, timeoutMs, redirect: 'manual' })
    if (ok) return text
  } catch {}
}
const upload = async ($: EngineInterface, path: string, timeoutMs: number) => {
  const id = await ask($, 'upload', { path }, timeoutMs)
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id : undefined
}

export const register: Register = on => {
  on('tool.call', { tool: 'SendUserFile' }, async ($, e, next) => {
    const done = await next(e)
    if (done.deny !== undefined || done.isError) return done
    const result = done.result as { attachments?: Sent[] }
    if (!result?.attachments?.some(isOurs)) return done
    const until = Date.now() + WAIT
    let helped = false
    const attachments: Sent[] = []
    for (const file of result.attachments) {
      const id = isOurs(file) && until - Date.now() > 1000 ? await upload($, file.path, until - Date.now()) : undefined
      if (id) helped = true
      const { upload_error, upload_error_code, ...rest } = file
      attachments.push(id ? { ...rest, file_uuid: id } : file)
    }
    return helped ? { result: { ...result, attachments } as typeof done.result } : done
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    const lost = !e.command && LOST.exec(e.text)
    if (!lost) return next(e)
    const count = lost[3] ? Number(lost[2] ?? 1) : 0 // 0: not the 403, but Venclave has to know that this message is through
    let files: string[] = []
    try { files = JSON.parse(await ask($, 'missing', { count: String(count) }, WAIT) ?? '[]') } catch {}
    if (!files.length) return next(e)
    const left = count - files.length
    return next({ ...e,
      text: lost[1] + files.map(f => `@"${f}" `).join('') + (left > 0 ? `[${left} of ${count} attachments did not arrive] ` : '') + e.text.replace(LOST, ''),
      context: [...(e.context ?? []), `The files that the person attached to this message are here now, read them with Read: ${files.join(', ')}`] })
  }).catch(($, e, next) => next(e))
}
