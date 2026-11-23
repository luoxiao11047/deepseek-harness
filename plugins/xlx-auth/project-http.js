/** Same-origin account routes mounted on DSH's WebServer. */
import { CatalogError, passwordRecord, validPassword } from './auth-store.js'
import { ADMIN_ROLE, AUTHORIZATION_PATH, isAccountIdentifier, isRoleCode, isRoleDisplayName, isUserNickname, isUsername } from './config.js'
import { accountStores } from './store-http.js'
import { accountKnowledge } from './knowledge-http.js'
import { ACCOUNT_PAGE_CSP, accountPage, escapeHtml } from './account-page.js'
import { AUTHORIZATION_PAGE_CSP, authorizationConfirmation, authorizationLogin } from './authorization-page.js'

const LOGIN_SECONDS = 12 * 60 * 60
const LOGIN_PATH = '/_xlx/login'
const MAX_BODY_BYTES = 8192
const MAX_TEAM_MEMBER_GRANTS = 200
const TEAM_MEMBER_ID = /^(?!lead$)[a-z][a-z0-9-]{0,31}$/

function header(request, name) {
  return request.headers instanceof Headers ? request.headers.get(name) : request.headers[name]
}
function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    // Form navigation must retain its same-origin Origin header for CSRF validation.
    'referrer-policy': 'same-origin',
    'content-type': 'application/json; charset=utf-8',
    ...headers,
  })
  res.end(typeof body === 'string' ? body : JSON.stringify(body))
}
class RequestError extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
  }
}
function showLogin(res, { status = 200, code, mcp, next = '' }) {
  const messages = {
    'invalid-login': '用户名或密码不正确，或账号未获授权',
    'mcp-login-only': '此账号仅可通过 MCP 客户端发起授权',
    'mcp-account-required': '此账号需要「使用 MCP」权限才能登录授权中心。',
    forbidden: '登录请求来源无效，请刷新此页面后重试',
    'rate-limit': '登录尝试过多，请稍后重试',
    busy: '登录服务繁忙，请稍后重试',
  }
  const error = code === undefined ? '' : `<p class="notice error" role="alert">${escapeHtml(messages[code] ?? '登录暂时失败，请稍后重试')}</p>`
  const query = next ? '?' + new URLSearchParams({ continue: next }) : ''
  const page = mcp ? authorizationLogin(query, error) : accountPage({
    title: '登录 DSH',
    heading: '登录 DSH',
    description: '使用管理员账号登录后台。',
    content: `${error}<form class="fields" method="post" action="${LOGIN_PATH}">
    <label>用户名<input name="username" autocomplete="username" required maxlength="63"></label>
    <label>密码<input name="password" type="password" autocomplete="current-password" required maxlength="256"></label>
    <button type="submit" class="primary">登录</button>
  </form>`,
  })
  send(res, status, page, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': mcp ? AUTHORIZATION_PAGE_CSP : ACCOUNT_PAGE_CSP,
  })
}

function showAuthorizationAccount(res, nickname) {
  send(res, 200, authorizationConfirmation({
    nickname,
    message: '请从 MCP 客户端发起授权',
  }), {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': AUTHORIZATION_PAGE_CSP,
  })
}

function isLoginPage(path) {
  return path === LOGIN_PATH || path === AUTHORIZATION_PATH || path === AUTHORIZATION_PATH.slice(0, -1)
}
async function readBody(req, media) {
  if (req.headers['content-type']?.split(';')[0] !== media) throw new RequestError(415, 'invalid-body')
  const parts = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > MAX_BODY_BYTES) throw new RequestError(413, 'invalid-body')
    parts.push(part)
  }
  const text = Buffer.concat(parts).toString('utf8')
  try {
    return media === 'application/json' ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text))
  } catch {
    throw new RequestError(400, 'invalid-body')
  }
}

/** Create routes and account lookup without opening another listener.
 * @param {object} options Account store, workspace nickname synchronization, revocation and OAuth login validation.
 * @returns {object} HTTP handler, identity reader and lifecycle cleanup.
 */
export function createAccountHttp({ store, revoke, syncWorkspaceNickname, secure, storeDirectory, knowledge, acceptsOAuthLogin, teamMembers = () => [] }) {
  const cookieName = secure ? '__Host-xlx_dsh_session' : 'xlx_dsh_session'
  const cookie = (token, age) =>
    `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`
  const attempts = new Map()
  let passwordOperations = 0
  let closed = false
  const tasks = new Set()
  const shutdown = new AbortController()
  const audienceOf = request => `${secure ? 'https' : 'http'}://${header(request, 'host') ?? new URL(request.url).host}`
  const oauthContinuation = (url, audience) => {
    const next = url.searchParams.get('continue') ?? ''
    const requestId = /^\/_xlx_oauth\/authorize\?request=([\w-]{43})$/.exec(next)?.[1]
    return requestId && acceptsOAuthLogin(audience, requestId) ? next : ''
  }
  const identity = (request) => {
    const audience = audienceOf(request)
    const matches = (header(request, 'cookie') ?? '')
      .split(';')
      .map((v) => v.trim())
      .filter((v) => v.startsWith(`${cookieName}=`))
    const token = matches.length === 1 ? matches[0].slice(cookieName.length + 1) : undefined
    return { token, audience, user: store.lookup(token, audience) }
  }
  const derive = async (operation) => {
    if (passwordOperations >= 4) throw new RequestError(429, 'busy')
    passwordOperations++
    try {
      return await operation()
    } finally {
      passwordOperations--
    }
  }
  const dispatch = async (req, res, signal) => {
    if (closed) throw new RequestError(503, 'unavailable')
    const { token, audience, user } = identity(req)
    const url = new URL(req.url, audience)
    if (url.origin !== audience) throw new RequestError(403, 'forbidden')
    if (
      !['GET', 'HEAD'].includes(req.method) &&
      (req.headers.origin !== audience || ![undefined, 'same-origin', 'none'].includes(req.headers['sec-fetch-site']))
    ) {
      throw new RequestError(403, 'forbidden')
    }
    if (isLoginPage(url.pathname)) {
      const next = oauthContinuation(url, audience)
      const mcp = url.pathname !== LOGIN_PATH || Boolean(next)
      if (req.method === 'GET') {
        if (next && user) send(res, 303, '', { location: next })
        else if (mcp && !next && user?.useHarness) showAuthorizationAccount(res, user.nickname)
        else showLogin(res, { mcp, next })
        return
      }
      if (req.method !== 'POST') throw new RequestError(405, 'method-not-allowed')
      if (url.pathname !== LOGIN_PATH && url.searchParams.get('action') === 'logout') {
        if (user) {
          store.logout(token, audience)
          await revoke()
        }
        send(res, 303, '', { location: AUTHORIZATION_PATH, 'set-cookie': cookie('', 0) })
        return
      }
      const now = Date.now()
      for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key)
      const key = req.socket.remoteAddress
      const attempt = attempts.get(key) ?? { count: 0, until: now + 60_000 }
      if (++attempt.count > 12 || attempts.size > 1000) throw new RequestError(429, 'rate-limit')
      attempts.set(key, attempt)
      const body = await readBody(req, 'application/x-www-form-urlencoded')
      if (!isUsername(body.username) || !validPassword(body.password)) throw new RequestError(401, 'invalid-login')
      const account = await derive(() => store.authenticate(body.username, body.password))
      if (!account || (!account.useHarness && !account.manageAccounts)) throw new RequestError(401, 'invalid-login')
      const resume = oauthContinuation(url, audience)
      if (mcp && !account.useHarness) throw new RequestError(403, 'mcp-account-required')
      if (!mcp && !account.manageAccounts) throw new RequestError(403, 'mcp-login-only')
      if (closed) throw new RequestError(503, 'unavailable')
      const nextToken = store.createLogin(account.id, audience, Date.now() + LOGIN_SECONDS * 1000)
      await revoke()
      send(res, 303, '', { location: resume || (mcp ? AUTHORIZATION_PATH : '/'), 'set-cookie': cookie(nextToken, LOGIN_SECONDS) })
      return
    }
    if (!user) throw new RequestError(401, 'login-required')
    if (url.pathname === '/_xlx/logout' && req.method === 'POST') {
      store.logout(token, audience)
      await revoke()
      send(res, 200, { ok: true }, { 'set-cookie': cookie('', 0) })
      return
    }
    if (!user.manageAccounts) throw new RequestError(403, 'forbidden')
    if (url.pathname === '/_xlx/me' && req.method === 'GET') {
      send(res, 200, { username: user.username, manageAccounts: user.manageAccounts })
      return
    }
    if (url.pathname === '/_xlx/summary' && req.method === 'GET') {
      send(res, 200, { ...store.summary(), currentUser: user.username })
      return
    }
    const listing = /^\/_xlx\/(users|roles)$/.exec(url.pathname)
    if (listing && req.method === 'GET') {
      const kind = listing[1]
      const roles = kind === 'roles'
      const search = (url.searchParams.get('search') ?? '').trim()
      const after = url.searchParams.get('after') ?? ''
      const enabled = url.searchParams.get('enabled') ?? ''
      const limit = Number(url.searchParams.get('limit') ?? 10)
      if (
        search.length > 63 ||
        !(roles ? /^[\p{L}\p{M}\p{N} _-]*$/u : /^[a-zA-Z0-9_-]*$/).test(search) ||
        (after !== '' && !isAccountIdentifier(kind, after)) ||
        !['', '0', '1'].includes(enabled) ||
        ![10, 20, 50].includes(limit) ||
        (roles && enabled !== '')
      )
        throw new RequestError(400, 'invalid-query')
      const page = store.page(kind, { search, after, enabled, limit })
      send(res, 200, roles ? { ...page, teamMembers: teamMembers() } : page)
      return
    }
    if (url.pathname === '/_xlx/catalog' && req.method === 'GET') {
      send(res, 200, { ...store.list(), currentUser: user.username })
      return
    }
    const resources = {
      req, url, store, directory: storeDirectory, signal, knowledge,
      currentAdmin: () => {
        const current = identity(req).user
        return !closed && current?.manageAccounts ? current : undefined
      },
    }
    const storeResponse = await accountStores(resources) ?? (knowledge && await accountKnowledge(resources))
    if (storeResponse) {
      if (!signal.aborted) send(res, storeResponse.status, storeResponse.body)
      return
    }
    const match = /^\/_xlx\/(users|roles)\/([^/]+)$/.exec(url.pathname)
    if (req.method !== 'PUT' || !match) throw new RequestError(404, 'not-found')
    const [, kind, name] = match
    if (!isAccountIdentifier(kind, name)) throw new RequestError(404, 'not-found')
    const body = await readBody(req, 'application/json')
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new RequestError(400, 'invalid-body')
    let userIdToSync
    if (kind === 'roles') {
      if (typeof body.useHarness !== 'boolean' || typeof body.manageAccounts !== 'boolean' ||
        (body.displayName !== undefined && !isRoleDisplayName(body.displayName)) ||
        (body.create !== undefined && typeof body.create !== 'boolean'))
        throw new RequestError(400, 'invalid-body')
      if (body.teamMembers !== undefined && !(body.teamMembers === null && name === ADMIN_ROLE) &&
        (!Array.isArray(body.teamMembers) || body.teamMembers.length > MAX_TEAM_MEMBER_GRANTS ||
          body.teamMembers.some(id => typeof id !== 'string' || !TEAM_MEMBER_ID.test(id)) ||
          new Set(body.teamMembers).size !== body.teamMembers.length)) {
        throw new RequestError(400, 'invalid-body')
      }
      store.saveRole(name, body)
    } else {
      if (
        typeof body.enabled !== 'boolean' ||
        !Array.isArray(body.roles) ||
        body.roles.length > 30 ||
        body.roles.some(role => !isRoleCode(role)) ||
        new Set(body.roles).size !== body.roles.length ||
        (body.password !== undefined && !validPassword(body.password)) ||
        (body.nickname !== undefined && !isUserNickname(body.nickname))
      )
        throw new RequestError(400, 'invalid-body')
      const credential = body.password === undefined ? undefined : await derive(() => passwordRecord(body.password))
      // Password derivation yields; an administrator may have been revoked meanwhile.
      if (!identity(req).user?.manageAccounts || closed) throw new RequestError(403, 'forbidden')
      const userId = store.saveUser(name, body, credential)
      if (body.nickname !== undefined) userIdToSync = userId
    }
    await revoke()
    if (userIdToSync !== undefined) await syncWorkspaceNickname(userIdToSync)
    send(res, 200, { ok: true })
  }
  return {
    identity,
    handle(req, res) {
      const disconnect = new AbortController()
      const onClose = () => disconnect.abort()
      res.once('close', onClose)
      const signal = AbortSignal.any([shutdown.signal, disconnect.signal])
      const task = dispatch(req, res, signal).catch((error) => {
        if (signal.aborted) {
          if (!res.writableEnded) res.destroy()
          return
        }
        if (res.headersSent) {
          res.destroy()
          return
        }
        const known = error instanceof RequestError || error instanceof CatalogError
        const status = error instanceof RequestError ? error.status : known ? 400 : 500
        const path = req.url?.split('?')[0]
        if (req.method === 'POST' && isLoginPage(path)) {
          const next = oauthContinuation(new URL(req.url, 'http://localhost'), audienceOf(req))
          showLogin(res, { status, code: known ? error.message : 'operation-failed', mcp: path !== LOGIN_PATH || Boolean(next), next })
          return
        }
        send(res, status, { error: known ? error.message : 'operation-failed' })
      }).finally(() => res.off('close', onClose))
      tasks.add(task)
      void task.finally(() => tasks.delete(task))
      return task
    },
    async close() {
      closed = true
      shutdown.abort()
      await Promise.allSettled(tasks)
      attempts.clear()
    },
  }
}
