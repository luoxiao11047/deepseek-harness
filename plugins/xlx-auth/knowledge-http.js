/** Administrator routes for WeKnora configuration, catalog and grants. */
import { z } from 'zod'
import { isAccountIdentifier } from './config.js'
import { libraryId } from './knowledge-service.js'
import { readJson } from './oauth-http.js'
import { weknoraSettings } from './weknora.js'

const size = 20
const grant = z.strictObject({ libraryId, canSearch: z.boolean() })

/** Handle knowledge routes after the account handler verifies the administrator. */
export async function accountKnowledge({ req, url, store, knowledge, currentAdmin, signal }) {
  const path = url.pathname
  const match = /^\/_xlx\/(users|roles)\/([^/]+)\/knowledge$/.exec(path)
  if (!match && !['/_xlx/knowledge', '/_xlx/knowledge/sync'].includes(path)) return
  const ok = body => ({ status: 200, body })
  const fail = (status, error) => ({ status, body: { error } })
  const method = req.method
  const page = Number(url.searchParams.get('page') ?? 1)
  const search = (url.searchParams.get('search') ?? '').trim()
  if (!Number.isSafeInteger(page) || page < 1 || page > 50 || search.length > 100) return fail(400, 'invalid-query')
  const offset = (page - 1) * size
  const paginate = items => ({ items: items.slice(0, size), hasMore: items.length > size })
  const current = knowledge.state()
  const db = store.knowledge
  if (path === '/_xlx/knowledge' && method === 'GET') return ok({
    settings: current?.settings ?? null,
    ...paginate(current ? db.catalog(current.source, size + 1, offset, search) : []),
  })
  if (path === '/_xlx/knowledge/sync' && method === 'POST') {
    const synced = await knowledge.sync(signal, currentAdmin)
    return typeof synced === 'number' ? ok({ synced }) : fail(synced === 'forbidden' ? 403 : 409, synced)
  }
  const kind = match?.[1]
  const name = match?.[2]
  const target = kind && isAccountIdentifier(kind, name) ? store.storeTarget(kind, name) : undefined
  if (match && !target) return fail(404, 'knowledge-account-missing')
  if (target && method === 'GET') {
    if (url.searchParams.get('available') === '1') {
      return ok(paginate(current ? db.grantable(kind, target.id, current.source, size + 1, offset, search) : []))
    }
    return ok(paginate(db.grants(kind, target.id, size + 1, offset)))
  }
  if (target && method === 'DELETE') {
    const id = libraryId.safeParse(url.searchParams.get('libraryId'))
    if (!id.success) return fail(400, 'invalid-body')
    db.revokeGrant(kind, target.id, id.data)
    return ok({ saved: true })
  }
  if (method !== 'PUT') return fail(405, 'method-not-allowed')
  let body
  try { body = await readJson(req) } catch (error) {
    return fail([413, 415].includes(error.status) ? error.status : 400, 'invalid-body')
  }
  signal.throwIfAborted()
  if (!currentAdmin()) return fail(403, 'forbidden')
  if (path === '/_xlx/knowledge') {
    const next = weknoraSettings.safeParse(body)
    if (!next.success) return fail(400, 'knowledge-invalid-settings')
    db.saveConnection(next.data)
    return ok({ saved: true })
  }
  if (!current) return fail(409, 'knowledge-unconfigured')
  if (knowledge.state()?.revision !== current.revision) return fail(409, 'knowledge-settings-changed')
  if (target) {
    const parsed = grant.safeParse(body)
    if (!parsed.success) return fail(400, 'invalid-body')
    const available = db.library(current.source, parsed.data.libraryId)
    if (!available?.active) return fail(409, 'knowledge-library-unavailable')
    const latest = store.storeTarget(kind, name)
    if (!latest?.enabled || latest.id !== target.id) return fail(409, 'knowledge-account-missing')
    db.saveGrant(kind, target.id, parsed.data.libraryId, parsed.data.canSearch)
    return ok({ saved: true })
  }
  return fail(405, 'method-not-allowed')
}
