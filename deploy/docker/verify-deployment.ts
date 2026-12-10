/** Public HTTP, authentication and WebSocket acceptance for a Docker release. */
import assert from 'node:assert/strict'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { lookup } from 'node:dns/promises'
import { hostname } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import WebSocket from 'ws'
import { AccountStore } from './auth/store.ts'

const COOKIE_NAME = 'dsh-password-session'
const TIMEOUT_MS = 15_000
const SESSION_LIFETIME_MS = 60_000
const MAX_PASSWORD_BYTES = 4096
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024

interface ProbeRequest {
  method?: string
  headers?: Record<string, string>
  body?: string | URLSearchParams
}

/** Preserve the configured Host while probing a container address behind the proxy. */
const requestPage = (url: URL, options: ProbeRequest = {}): Promise<Response> => {
  return new Promise((resolve, reject) => {
    const body = options.body?.toString()
    const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      method: options.method ?? 'GET', headers: options.headers ?? {}, signal: AbortSignal.timeout(TIMEOUT_MS),
    }, (response) => {
      const chunks: Buffer[] = []
      let size = 0
      response.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > MAX_RESPONSE_BYTES) { response.destroy(new Error('Verification response exceeds the size limit')); return }
        chunks.push(chunk)
      })
      response.once('error', reject)
      response.once('end', () => {
        const headers = new Headers()
        for (const [name, values] of Object.entries(response.headers)) {
          if (values !== undefined) for (const value of Array.isArray(values) ? values : [values]) headers.append(name, value)
        }
        resolve(new Response(Buffer.concat(chunks), { status: response.statusCode ?? 500, headers }))
      })
    })
    request.once('error', reject)
    request.end(body)
  })
}

/** Read a provisioning secret from protected stdin without including it in diagnostics. */
const readPassword = async (): Promise<string> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of process.stdin) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += data.length
    assert(size <= MAX_PASSWORD_BYTES, 'Password input exceeds the supported size')
    chunks.push(data)
  }
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/u, '')
}

/** Verify that the public reverse proxy upgrades an authenticated RPC socket. */
const verifyWebSocket = async (url: URL, cookie: string, publicUrl: URL): Promise<{ socket: WebSocket, closed: Promise<void> }> => {
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, {
      headers: { host: publicUrl.host, origin: publicUrl.origin, cookie }, handshakeTimeout: TIMEOUT_MS,
    })
    const closed = new Promise<void>((done) => { socket.once('close', () => done()) })
    socket.once('open', () => resolve({ socket, closed }))
    socket.on('error', reject)
  })
}

/** Exercise the public route with either the configured password or a temporary local session. */
const run = async (): Promise<void> => {
  const publicUrl = new URL(process.env.DSH_WEB_PUBLIC_URL ?? 'https://example.com/dsh/')
  if (process.argv.includes('--healthcheck')) {
    const address = await lookup(hostname(), { family: 4 })
    const response = await requestPage(new URL(`http://${address.address}:3080/`), {
      headers: { host: publicUrl.host },
    })
    assert.equal(response.status, 401, 'Login readiness status')
    assert.match(await response.text(), /type=["']password["']/u, 'Login readiness form')
    return
  }
  const baseUrl = new URL(process.env.DSH_VERIFY_URL ?? publicUrl.href)
  const passwordMode = process.argv.includes('--password-stdin')
  const headers = { host: publicUrl.host }
  const fetchPage = (path: string, init: ProbeRequest = {}): Promise<Response> => requestPage(new URL(path, baseUrl), {
    ...init, headers: { ...headers, ...(init.method === 'POST' ? { origin: publicUrl.origin } : {}), ...init.headers },
  })
  const root = await fetchPage('./')
  assert.equal(root.status, 401, 'Anonymous homepage status')
  assert.equal(root.headers.get('referrer-policy'), 'same-origin', 'Native form preserves its same-origin Origin header')
  const form = await root.text()
  if (/<form\b[^>]*\baction=["']\.\/setup["']/u.test(form)) {
    throw new Error('Administrator initialization is incomplete; set the admin password in the browser, then retry deployment verification')
  }
  assert.match(form, /name=["']username["']/u, 'Account input')
  assert.match(form, /type=["']password["']/u, 'Password input')
  assert.match(form, /autocomplete=["']current-password["']/u, 'Password manager support')
  for (const path of ['?token=invalid-legacy-token', 'connect?token=invalid-legacy-token', 'index.html', 'api/remote.mux']) {
    const response = await fetchPage(path)
    assert([401, 403, 404].includes(response.status), 'Anonymous or legacy token request must be refused')
    assert.equal(response.headers.get('set-cookie'), null, 'Rejected requests must not receive a session')
    await response.arrayBuffer()
  }
  for (const origin of ['https://invalid.example', 'null']) {
    const csrf = await fetchPage('login', {
      method: 'POST', headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'username=admin&password=invalid',
    })
    assert.equal(csrf.status, 403, 'Cross-site or opaque-origin login status')
    assert.equal(csrf.headers.get('set-cookie'), null, 'Rejected origins must not receive a session')
    await csrf.arrayBuffer()
  }
  let store: AccountStore | undefined
  let sessionValue: string | undefined
  try {
    let cookie: string
    if (passwordMode) {
      const password = await readPassword()
      const rejected = await fetchPage('login', {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ username: 'admin', password: `${password}-invalid` }),
      })
      assert.equal(rejected.status, 401, 'Incorrect password status')
      assert.equal(rejected.headers.get('referrer-policy'), 'same-origin', 'Retry form preserves its same-origin Origin header')
      assert.equal(rejected.headers.get('set-cookie'), null, 'Incorrect password must not set a cookie')
      await rejected.arrayBuffer()
      await delay(1100)
      const login = await fetchPage('login', {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ username: 'admin', password }),
      })
      assert.equal(login.status, 303, 'Successful password login status')
      assert.equal(login.headers.get('location'), './', 'Login redirect stays within deployment')
      const setCookie = login.headers.get('set-cookie') ?? ''
      assert.match(setCookie, /;\s*HttpOnly/iu, 'HttpOnly cookie')
      assert.match(setCookie, /;\s*SameSite=Strict/iu, 'SameSite cookie')
      if (publicUrl.protocol === 'https:') assert.match(setCookie, /;\s*Secure/iu, 'Secure cookie')
      assert(setCookie.includes(`Path=${publicUrl.pathname}`), 'Cookie path matches public prefix')
      cookie = setCookie.split(';', 1)[0] ?? ''
      assert(cookie.startsWith(`${COOKIE_NAME}=`), 'Password-specific session cookie')
      sessionValue = cookie.slice(COOKIE_NAME.length + 1)
      await login.arrayBuffer()
    } else {
      store = AccountStore.open(process.env.DSH_AUTH_DATABASE_PATH ?? '/data/auth/accounts.sqlite')
      const session = store.createSession('admin', SESSION_LIFETIME_MS)
      sessionValue = session.value
      cookie = `${COOKIE_NAME}=${session.value}`
    }
    const page = await fetchPage('./', { headers: { cookie } })
    assert.equal(page.status, 200, 'Authenticated homepage status')
    const html = await page.text()
    const moduleTag = [...html.matchAll(/<script\b[^>]*>/gu)]
      .find(match => /\btype=["']module["']/u.test(match[0]))?.[0] ?? ''
    const script = /\bsrc=["']([^"']+)["']/u.exec(moduleTag)?.[1]
    assert(script, 'Application JavaScript entry exists')
    const assetUrl = new URL(script, baseUrl)
    assert.equal(assetUrl.origin, baseUrl.origin, 'Application asset origin')
    const asset = await requestPage(assetUrl, { headers: { ...headers, cookie } })
    assert.equal(asset.status, 200, 'Authenticated JavaScript status')
    assert((await asset.arrayBuffer()).byteLength > 100, 'Application JavaScript content')
    const websocket = await verifyWebSocket(new URL('api/remote.mux', baseUrl), cookie, publicUrl)
    try {
      assert.equal(websocket.socket.readyState, WebSocket.OPEN, 'WebSocket remains connected before logout')
      const crossSiteLogout = await fetchPage('logout', { method: 'POST', headers: { cookie, origin: 'https://invalid.example' } })
      assert.equal(crossSiteLogout.status, 403, 'Cross-site logout status')
      await crossSiteLogout.arrayBuffer()
      const logout = await fetchPage('logout', { method: 'POST', headers: { cookie } })
      assert.equal(logout.status, 303, 'Logout status')
      await logout.arrayBuffer()
      let timeout: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([websocket.closed, new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(() => reject(new Error('Logout did not close the authenticated WebSocket')), TIMEOUT_MS)
        })])
      } finally { clearTimeout(timeout) }
    } finally { websocket.socket.terminate() }
    const revoked = await fetchPage('./', { headers: { cookie } })
    assert.equal(revoked.status, 401, 'Logged-out session is revoked')
    await revoked.arrayBuffer()
    console.info('PASS public login, legacy rejection, CSRF, authenticated page/assets, WebSocket and logout')
  } finally {
    if (sessionValue !== undefined) {
      store ??= AccountStore.open(process.env.DSH_AUTH_DATABASE_PATH ?? '/data/auth/accounts.sqlite')
      store.revokeSession(sessionValue)
    }
    store?.close()
  }
}

void run().catch((error: unknown) => {
  console.error('Deployment verification failed', error instanceof Error ? error.message : 'Unknown verification failure')
  process.exitCode = 1
})
