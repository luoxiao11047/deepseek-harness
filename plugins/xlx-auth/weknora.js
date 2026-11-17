/** Bounded read-only WeKnora requests using credentials resolved on each operation. */
import { z } from 'zod'

export const weknoraSettings = z.strictObject({
  baseUrl: z.string().trim().max(400),
  tenantId: z.string().trim().max(100).default(''),
  credentialRef: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
}).transform((value, ctx) => {
  const url = URL.parse(value.baseUrl)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    ctx.addIssue({ code: 'custom', message: 'Invalid WeKnora URL' })
    return z.NEVER
  }
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/api\/v1$/, '') + '/api/v1/'
  return { ...value, baseUrl: url.href }
})

/** Validate and bound upstream responses. Keep raw responses and headers outside the model context. */
export const createWeKnoraClient = (resolve) => async (settings, path, signal, body, text = false) => {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(15000)])
  const credential = await resolve(settings.credentialRef)
  if (!credential?.value) throw new Error('knowledge-credential-missing')
  const res = await fetch(new URL(path, settings.baseUrl), {
    signal: deadline, redirect: 'error',
    headers: {
      'X-API-Key': credential.value,
      ...(settings.tenantId ? { 'X-Tenant-ID': settings.tenantId } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  })
  if (!res.ok) {
    await res.body?.cancel()
    throw new Error('knowledge-upstream-unavailable')
  }
  const chunks = []
  let size = 0
  for await (const part of res.body) {
    size += part.byteLength
    if (size > 4 * 1024 * 1024) throw new Error('knowledge-response-too-large')
    chunks.push(part)
  }
  const content = Buffer.concat(chunks).toString('utf8')
  if (text) return content
  const data = JSON.parse(content)
  if (data.success !== true || !Object.hasOwn(data, 'data')) throw new Error('knowledge-invalid-response')
  return data
}
