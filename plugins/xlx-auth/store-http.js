/** Administrator routes for the store directory and direct user or role grants. */
import { isAccountIdentifier } from './config.js'
import { readJson } from './oauth-http.js'
import { directoryCursor, storeIds, storeKey } from './store-directory.js'

/**
 * Serve store management after the account handler has authenticated the administrator.
 * @param {object} input Request, target URL, directory, storage and authorization checks.
 * @returns {Promise<{status: number, body: object} | undefined>} Response for a matching route.
 */
export async function accountStores({ req, url, store, directory, currentAdmin, signal }) {
  const fail = (status, error) => ({ status, body: { error } })
  const ok = body => ({ status: 200, body })
  const directoryFailure = error => fail(error === 'store-unavailable' ? 409 : 503, error)
  const { pathname, searchParams } = url
  if (pathname === '/_xlx/store-directory' && req.method === 'GET') {
    if (!directory) return fail(503, 'store-directory-disabled')
    const search = (searchParams.get('search') ?? '').trim()
    const after = searchParams.get('after')
    if (search.length > 100 || (after !== null && !directoryCursor.safeParse(after).success)) {
      return fail(400, 'invalid-query')
    }
    const result = await directory.page(search, after, signal)
    if (!currentAdmin()) return fail(403, 'forbidden')
    return result.error ? directoryFailure(result.error) : ok(result)
  }

  const match = /^\/_xlx\/(users|roles)\/([^/]+)\/stores$/.exec(pathname)
  if (!match) return
  const [, kind, name] = match
  if (!isAccountIdentifier(kind, name)) return fail(400, 'invalid-query')
  const target = store.storeTarget(kind, name)
  if (!target) return fail(404, kind === 'users' ? 'store-user-missing' : 'store-role-missing')

  if (req.method === 'GET') {
    const after = searchParams.get('after') ?? ''
    if (after && !storeKey.safeParse(after).success) return fail(400, 'invalid-query')
    return ok({ ...store.storeGrants(kind, target.id, after), directoryConfigured: Boolean(directory), enabled: Boolean(target.enabled) })
  }
  if (req.method === 'DELETE') {
    const key = storeKey.safeParse(searchParams.get('storeId'))
    if (!key.success) return fail(400, 'invalid-body')
    const changed = store.revokeStore(kind, target.id, key.data)
    return ok({ changed, storeCount: store.countStores(kind, target.id) })
  }
  if (req.method !== 'POST') return fail(405, 'method-not-allowed')
  if (!directory) return fail(503, 'store-directory-disabled')
  let body
  try {
    body = await readJson(req)
  } catch (error) {
    return fail([413, 415].includes(error.status) ? error.status : 400, 'invalid-body')
  }
  const parsed = storeIds.safeParse(body?.storeIds)
  if (!parsed.success) return fail(400, 'invalid-body')
  if (!target.enabled) return fail(409, 'store-user-disabled')
  const checked = await directory.verify([...new Set(parsed.data)], signal)
  const admin = currentAdmin()
  if (!admin) return fail(403, 'forbidden')
  signal.throwIfAborted()
  const latest = store.storeTarget(kind, name)
  if (!latest || latest.id !== target.id) return fail(404, kind === 'users' ? 'store-user-missing' : 'store-role-missing')
  if (!latest.enabled) return fail(409, 'store-user-disabled')
  if (checked.error) return directoryFailure(checked.error)
  const changed = store.grantStores(kind, target.id, admin.id, checked.items)
  return ok({ changed, storeCount: store.countStores(kind, target.id) })
}
