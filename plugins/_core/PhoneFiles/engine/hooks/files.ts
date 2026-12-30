// In a chat on a further Claude account the phone is still on the first one, and a file can't be uploaded with this chat's
// login: the server says 403. Only for that, Venclave is asked to have the app upload it. Every other no, like one for privacy,
// stays a no, and what fails again stays as it was.
import type { EngineInterface, Register } from 'claude-code'

const WAIT = 25_000 // milliseconds for all files of one call; Claude Code gives a hook 30 seconds
const REFUSED = 'upload failed: server returned 403'
type Sent = { path: string; file_uuid?: string; upload_error?: string; upload_error_code?: string }

const isOurs = (file: Sent) => !file.file_uuid && file.upload_error === REFUSED

const upload = async ($: EngineInterface, path: string, timeoutMs: number): Promise<string | undefined> => {
  try {
    const { port, token } = JSON.parse(await $.fs.read(`${$.plugin.root}/bridge.json`))
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[a-f0-9]{64}$/.test(token)) return
    const { ok, text } = await $.http.fetch(`http://127.0.0.1:${port}/upload?${new URLSearchParams({ session: await $.session.id(), path })}`,
      { method: 'POST', headers: { authorization: `Bearer ${token}` }, timeoutMs, redirect: 'manual' })
    if (ok && /^[0-9a-f-]{36}$/i.test(text)) return text
  } catch {}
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
}
