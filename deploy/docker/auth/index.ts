/** Password-only browser authentication mounted by the Docker overlay. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isAbsolute } from 'node:path'
import type { ConnectionTrustRequest, PeerScope } from '@deepseek-ai/dsh-client-connection'
import { isLoopbackHost } from '@deepseek-ai/dsh-host-webserver'
import { AccountStore } from './store.ts'
import { ADMIN_USERNAME, MAX_PASSWORD_BYTES } from './constants.ts'
import { createSetupKey, type SetupKey } from './setup-key.ts'
import { renderLoginPage, renderSetupPage, type LoginNotice, type SetupNotice } from './login-page.ts'

/** Deployment authentication plugin name. */
export const name = 'deployment-password-auth'
/** Authentication and HTTP services supplied by the Web profile. */
export const inject = ['connection', 'connection.authentication', 'webServer']

/** Limits and persistent storage configured by the deployment overlay. */
export interface Config {
  /** Absolute location of the private SQLite account database, created on first startup. */
  databasePath: string
  /** Browser URL with a final slash; HTTP is allowed only on literal loopback addresses. */
  publicUrl: string
  /** Absolute lifetime of a browser login, in milliseconds. */
  sessionLifetimeMs: number
  /** Minimum spacing of expensive password checks across the deployment. */
  minLoginIntervalMs: number
  /** Maximum simultaneous password checks and body readers. */
  maxConcurrentLogins: number
}

/** Validate resource bounds before publishing any login routes. */
export const Config: z<Config> = z.object({
  databasePath: z.string().required(),
  publicUrl: z.string().required(),
  sessionLifetimeMs: z.natural().min(1000).max(2_147_483_647).default(43_200_000),
  minLoginIntervalMs: z.natural().min(1).default(1000),
  maxConcurrentLogins: z.natural().min(1).max(2).default(2),
})

const COOKIE_NAME = 'dsh-password-session'
const MAX_BODY_BYTES = 4096
const MAX_SETUP_BODY_BYTES = 8192
const BODY_TIMEOUT_MS = 5000
const MAX_ACTIVE_PEERS = 64
const NO_STORE_HEADERS = {
  'cache-control': 'no-store', 'referrer-policy': 'same-origin', 'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
}

class LoginRequestError extends Error {
  constructor(readonly status: number) { super('Password login request rejected') }
}

const header = (headers: ConnectionTrustRequest['headers'], key: string): string | undefined => {
  if (headers instanceof Headers) return headers.get(key) ?? undefined
  const value = headers[key]
  return typeof value === 'string' ? value : undefined
}

const browserCredential = (headers: ConnectionTrustRequest['headers']): string | undefined => {
  const pairs = header(headers, 'cookie')?.split(';').map(part => part.trim()) ?? []
  const matches = pairs.filter(part => part.startsWith(`${COOKIE_NAME}=`))
  return matches.length === 1 ? matches[0]!.slice(COOKIE_NAME.length + 1) : undefined
}

const readForm = (request: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<URLSearchParams> => {
  if (request.headers['content-type']?.split(';', 1)[0]?.trim() !== 'application/x-www-form-urlencoded') {
    return Promise.reject(new LoginRequestError(415))
  }
  if (Number(request.headers['content-length'] ?? 0) > maxBytes) return Promise.reject(new LoginRequestError(413))
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const cleanup = (): void => {
      clearTimeout(timer)
      request.off('data', onData)
      request.off('end', onEnd)
      request.off('error', onError)
      request.off('aborted', onAborted)
    }
    const fail = (status: number): void => { cleanup(); request.resume(); reject(new LoginRequestError(status)) }
    const onData = (chunk: Buffer): void => {
      size += chunk.length
      if (size > maxBytes) { fail(413); return }
      chunks.push(chunk)
    }
    const onEnd = (): void => { cleanup(); resolve(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))) }
    const onError = (): void => { fail(400) }
    const onAborted = (): void => { fail(400) }
    const timer = setTimeout(() => { fail(408) }, BODY_TIMEOUT_MS)
    timer.unref()
    request.on('data', onData)
    request.once('end', onEnd)
    request.once('error', onError)
    request.once('aborted', onAborted)
  })
}

const loginResponse = (response: ServerResponse, status: number, notice?: LoginNotice, request?: IncomingMessage): void => {
  const language = request?.headers['accept-language']?.toLowerCase().startsWith('en') ? 'en' : 'zh'
  response.writeHead(status, { ...NO_STORE_HEADERS, 'content-type': 'text/html; charset=utf-8' })
  response.end(renderLoginPage(notice, language))
}

const setupResponse = (response: ServerResponse, status: number, requiresCode: boolean, notice?: SetupNotice, request?: IncomingMessage): void => {
  const language = request?.headers['accept-language']?.toLowerCase().startsWith('en') ? 'en' : 'zh'
  response.writeHead(status, { ...NO_STORE_HEADERS, 'content-type': 'text/html; charset=utf-8' })
  response.end(renderSetupPage(notice, language, requiresCode))
}

/**
 * Attach password authentication to the deployed Web profile.
 * @param ctx - plugin scope owning routes, Peers, and account storage.
 * @param config - validated public URL, database location, and resource limits.
 */
export const apply = async (ctx: Context, config: Config): Promise<void> => {
  const publicUrl = new URL(config.publicUrl)
  const secure = publicUrl.protocol === 'https:'
  const loopback = isLoopbackHost(publicUrl.hostname.replace(/^\[|\]$/gu, ''))
  const localHttp = publicUrl.protocol === 'http:' && loopback
  if ((!secure && !localHttp) || publicUrl.username || publicUrl.password || publicUrl.search || publicUrl.hash
    || !/^\/[A-Za-z0-9/_-]*\/$|^\/$/u.test(publicUrl.pathname)) {
    throw new Error('Password login requires HTTPS or a literal HTTP loopback URL ending in a slash')
  }
  if (!isAbsolute(config.databasePath)) {
    throw new Error('Password account database requires an absolute path')
  }
  const store = AccountStore.open(config.databasePath)
  let setupKey: SetupKey | undefined
  try {
    if (!store.hasAccounts && !loopback) setupKey = createSetupKey(config.databasePath)
  } catch (error) {
    store.close()
    throw error
  }
  const sessions = new Map<string, { peer: PeerScope; expiresAt: number; timer: ReturnType<typeof setTimeout> }>()
  const pending = new Set<Promise<void>>()
  const requests = new Set<IncomingMessage>()
  let stopped = false
  let nextLoginAt = 0

  const release = (value: string): Promise<void> => {
    const session = sessions.get(value)
    if (session === undefined) return Promise.resolve()
    sessions.delete(value)
    clearTimeout(session.timer)
    return session.peer.dispose()
  }
  const reportRelease = (value: string): void => {
    void release(value).catch(() => { ctx.logger.error('Password session cleanup failed') })
  }
  const authenticate = (request: ConnectionTrustRequest): PeerScope | undefined => {
    if (stopped || header(request.headers, 'host') !== publicUrl.host) return undefined
    const value = browserCredential(request.headers)
    if (value === undefined) return undefined
    const stored = store.findSession(value)
    if (stored === undefined) { reportRelease(value); return undefined }
    const existing = sessions.get(value)
    if (existing !== undefined) return existing.peer.signal.aborted ? undefined : existing.peer
    if (sessions.size >= MAX_ACTIVE_PEERS) {
      const oldest = sessions.keys().next().value
      if (oldest !== undefined) { store.revokeSession(oldest); reportRelease(oldest) }
    }
    const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
    const timer = setTimeout(() => { reportRelease(value) }, Math.max(0, stored.expiresAt - Date.now()))
    timer.unref()
    sessions.set(value, { peer, expiresAt: stored.expiresAt, timer })
    return peer
  }
  ctx.effect(() => async () => {
    stopped = true
    for (const request of requests) request.destroy()
    await Promise.allSettled([...pending])
    await Promise.allSettled([...sessions.keys()].map(release))
    store.close()
  }, 'password-auth: pending requests and storage')
  ctx.connection.authentication.register({ authenticate })
  ctx.on('webserver/entry-url', (_baseUrl, entries) => {
    entries.push({ label: 'dsh web', url: publicUrl.href, open: true })
  })
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/', auth: 'anonymous',
    resource: async (request) => {
      if (!store.hasAccounts) return new Response(request.method === 'HEAD' ? null : renderSetupPage(undefined,
        request.headers.get('accept-language')?.toLowerCase().startsWith('en') ? 'en' : 'zh', !loopback),
      { status: 401, headers: { ...NO_STORE_HEADERS, 'content-type': 'text/html; charset=utf-8' } })
      const peer = authenticate({ headers: request.headers })
      if (peer === undefined) return new Response(request.method === 'HEAD' ? null : renderLoginPage(undefined,
        request.headers.get('accept-language')?.toLowerCase().startsWith('en') ? 'en' : 'zh'),
      { status: 401, headers: { ...NO_STORE_HEADERS, 'content-type': 'text/html; charset=utf-8' } })
      if (new URL(request.url).search) return new Response(null, { status: 303, headers: { ...NO_STORE_HEADERS, location: './' } })
      return ctx.webServer.readResource(new Request(new URL('/index.html', request.url), {
        method: request.method, headers: request.headers, signal: request.signal,
      }), peer)
    },
  }), 'password-auth: root form')

  const cookie = (value: string, maxAge: number): string => {
    return `${COOKIE_NAME}=${value}; Path=${publicUrl.pathname}; Max-Age=${String(maxAge)};${secure ? ' Secure;' : ''} HttpOnly; SameSite=Strict`
  }
  const login = async (request: IncomingMessage, response: ServerResponse, mode: 'login' | 'logout' | 'setup'): Promise<void> => {
    if (request.method !== 'POST') { response.writeHead(405, { ...NO_STORE_HEADERS, allow: 'POST' }); response.end(); return }
    if (header(request.headers, 'host') !== publicUrl.host || header(request.headers, 'origin') !== publicUrl.origin
      || header(request.headers, 'sec-fetch-site') === 'cross-site') {
      response.writeHead(403, NO_STORE_HEADERS); response.end(); return
    }
    const setup = mode === 'setup'
    const reply = (status: number, notice: 'invalid' | 'busy' | 'unavailable'): void => {
      if (setup) setupResponse(response, status, !loopback, notice, request)
      else loginResponse(response, status, notice, request)
    }
    if (stopped) { reply(503, 'unavailable'); return }
    if (mode === 'logout') {
      const value = browserCredential(request.headers)
      if (value !== undefined) { store.revokeSession(value); await release(value) }
      response.writeHead(303, { ...NO_STORE_HEADERS, location: './', 'set-cookie': cookie('', 0) }); response.end(); return
    }
    if (setup && store.hasAccounts) { response.writeHead(404, NO_STORE_HEADERS); response.end(); return }
    if (setup && loopback && !isLoopbackHost(request.socket.remoteAddress ?? '')) {
      response.writeHead(403, NO_STORE_HEADERS); response.end(); return
    }
    if (pending.size >= config.maxConcurrentLogins || Date.now() < nextLoginAt) {
      response.setHeader('retry-after', String(Math.max(1, Math.ceil(config.minLoginIntervalMs / 1000))))
      reply(429, 'busy'); return
    }
    nextLoginAt = Date.now() + config.minLoginIntervalMs
    const form = await readForm(request, setup ? MAX_SETUP_BODY_BYTES : MAX_BODY_BYTES)
    if (setup) {
      if (form.getAll('username').length !== 1 || form.get('username') !== ADMIN_USERNAME
        || form.getAll('password').length !== 1 || form.getAll('confirmPassword').length !== 1
        || form.getAll('setupCode').length > 1 || (!loopback && form.getAll('setupCode').length !== 1)) {
        reply(400, 'invalid'); return
      }
      const password = form.get('password')!
      if (password.length === 0 || Buffer.byteLength(password) > MAX_PASSWORD_BYTES) { reply(400, 'invalid'); return }
      if (password !== form.get('confirmPassword')) { setupResponse(response, 400, !loopback, 'mismatch', request); return }
      if (!loopback && !setupKey?.accepts(form.get('setupCode')!)) { reply(403, 'invalid'); return }
      if (stopped || request.aborted || request.socket.destroyed || response.destroyed) return
      const created = await store.initializeAdmin(password)
      if (created) {
        try {
          setupKey?.remove()
        } catch (_cleanupFailed) {
          // The committed account keeps setup closed even if the obsolete private file remains.
          ctx.logger.warn('Administrator initialized; removing its obsolete setup code file failed')
        }
      }
      if (stopped || request.aborted || request.socket.destroyed || response.destroyed) return
      if (!created) { loginResponse(response, 409, 'initialized', request); return }
      response.writeHead(303, { ...NO_STORE_HEADERS, location: './' }); response.end(); return
    }
    if (form.getAll('username').length !== 1 || form.getAll('password').length !== 1) {
      loginResponse(response, 401, 'invalid', request); return
    }
    const username = form.get('username')!
    const accepted = await store.verify(username, form.get('password')!)
    if (stopped || request.aborted || request.socket.destroyed || response.destroyed) return
    if (!accepted) { loginResponse(response, 401, 'invalid', request); return }
    const previous = browserCredential(request.headers)
    if (previous !== undefined) { store.revokeSession(previous); await release(previous) }
    const session = store.createSession(username, config.sessionLifetimeMs)
    response.writeHead(303, { ...NO_STORE_HEADERS, location: './',
      'set-cookie': cookie(session.value, Math.floor(config.sessionLifetimeMs / 1000)),
    })
    response.end()
  }
  for (const mode of ['login', 'logout', 'setup'] as const) {
    const path = '/' + mode
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact', path, auth: 'anonymous',
      handler(request, response) {
        const task = login(request, response, mode).catch((error: unknown) => {
          if (response.destroyed || response.headersSent) return
          const reply = (status: number, notice: 'invalid' | 'unavailable'): void => {
            if (mode === 'setup') setupResponse(response, status, !loopback, notice, request)
            else loginResponse(response, status, notice, request)
          }
          if (error instanceof LoginRequestError) { reply(error.status, 'invalid'); return }
          ctx.logger.error('Password authentication storage failed')
          reply(503, 'unavailable')
        })
        pending.add(task)
        requests.add(request)
        void task.finally(() => { pending.delete(task); requests.delete(request) })
        return task
      },
    }), `password-auth: ${path}`)
  }
  ctx.on('webserver/upgrade', async (_request, socket, _head, peer, next) => {
    if (peer === undefined || ![...sessions.values()].some(session => session.peer === peer)) { await next(); return }
    const abort = (): void => { socket.destroy() }
    const remove = (): void => { peer.signal.removeEventListener('abort', abort) }
    peer.signal.addEventListener('abort', abort, { once: true })
    socket.once('close', remove)
    if (peer.signal.aborted) { socket.destroy(); return }
    try { await next() } catch (error) { socket.destroy(); throw error }
  })
}
