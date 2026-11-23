/** Render the xlx-oauth visual template with project account forms. */
import { readFileSync } from 'node:fs'
import { AUTHORIZATION_PATH } from './config.js'
import { ACCOUNT_PAGE_CSP, escapeHtml } from './account-page.js'

const assetRoot = new URL('./authorization/', import.meta.url)
const assetPath = AUTHORIZATION_PATH + 'assets/'
const page = readFileSync(new URL('page.html', assetRoot), 'utf8')
const icon = path => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="${path}"/></svg>`
const account = icon('M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4 22v-3a8 6 0 0 1 16 0v3')
const lock = icon('M4 10h16v12H4zM7 10V7a5 5 0 0 1 10 0v3')
const eye = icon('M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z')
const arrow = '<svg class="button-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>'
const check = icon('M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20Zm-5 10 3 3 7-7')

/** CSP permits local styles, brand images and page scripts. */
export const AUTHORIZATION_PAGE_CSP = ACCOUNT_PAGE_CSP + "; style-src-elem 'self'; img-src 'self'; script-src 'self'"

/**
 * @param {object} server DSH WebServer route registry.
 * @returns {() => void} Unregister the authorization page assets.
 */
export function registerAuthorizationAssets(server) {
  const files = [
    ['favicon.ico', 'image/vnd.microsoft.icon', '/favicon.ico'],
    ['authorization.css', 'text/css; charset=utf-8'],
    ['base.css', 'text/css; charset=utf-8'],
    ['password.js', 'text/javascript; charset=utf-8'],
    ['logo.png', 'image/png'],
    ['face-wash-bear-logo.png', 'image/png'],
  ].map(([name, type, path = assetPath + name]) => ({ path, type, body: readFileSync(new URL(name, assetRoot)) }))
  const disposers = files.map(({ path, type, body }) => server.register({
    kind: 'exact', path, auth: 'anonymous',
    handler(req, res) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { allow: 'GET, HEAD' }).end()
        return
      }
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' })
      res.end(req.method === 'GET' ? body : undefined)
    },
  }))
  return () => disposers.forEach(dispose => dispose())
}

function document(panel, { login = false, script, callback } = {}) {
  const slots = {
    panel,
    variant: login ? '' : ' authorization-shell--confirmation',
    introduction: login ? '<p>登录洗脸熊授权中心，完成账号授权</p>' : '',
    script: script ? `<script defer src="${assetPath}${script}"></script>` : '',
    refresh: callback ? `<meta http-equiv="refresh" content="0; url=${escapeHtml(callback.href)}">` : '',
  }
  return page.replace(/{{(variant|introduction|panel|script|refresh)}}/g, (_, key) => slots[key])
}

/**
 * @param {string} query Encoded OAuth continuation query, if present.
 * @param {string} error Trusted markup for a failed sign-in.
 * @returns {string} Authorization sign-in document.
 */
export function authorizationLogin(query, error) {
  return document(`<section id="signed-out" class="account-panel">
    <div class="mode-switch login-only"><span class="active">账号登录</span></div>
    <h2>欢迎登录</h2>
    <p class="panel-subtitle">使用 DSH 用户名和密码登录</p>
    ${error}
    <form method="post" action="${AUTHORIZATION_PATH}${escapeHtml(query)}">
      <label class="account-field">
        <span class="field-label"><span aria-hidden="true">*</span> 用户名</span>
        <span class="input-wrapper"><span class="field-icon">${account}</span>
          <input name="username" required maxlength="63" autocomplete="username" placeholder="请输入用户名">
        </span>
      </label>
      <div class="account-field">
        <label class="field-label" for="account-password"><span aria-hidden="true">*</span> 密码</label>
        <div class="input-wrapper"><span class="field-icon">${lock}</span>
          <input id="account-password" name="password" type="password" required maxlength="256" autocomplete="current-password" placeholder="请输入密码">
          <button class="password-visibility" id="toggle-password" type="button" aria-label="显示密码" aria-pressed="false">${eye}</button>
        </div>
      </div>
      <button class="submit-button primary" type="submit"><span>登录</span>${arrow}</button>
    </form>
    <div class="account-note">${lock}应用分别管理你的数据访问权限</div>
  </section>`, { login: true, script: 'password.js' })
}

/**
 * @param {{nickname?: string, callback?: URL, message?: string, error?: boolean}} details Authorization display name or request status.
 * @returns {string} Confirmation document with available actions.
 */
export function authorizationConfirmation({ nickname, callback, message, error }) {
  const identity = nickname ? `<div class="confirmation-account">
    <span class="confirmation-avatar">${account}</span>
    <div class="confirmation-identity">
      <strong>${escapeHtml(nickname)}</strong>
    </div>
  </div>` : ''
  const actions = callback ? `<form method="post">
    <button class="submit-button primary" type="submit" name="decision" value="allow"><span>授权</span>${arrow}</button>
    <div class="secondary-actions"><button class="text-button" type="submit" name="decision" value="deny">拒绝授权</button></div>
  </form>` : nickname ? `<button class="submit-button primary is-disabled" type="button" disabled><span>授权</span>${arrow}</button>
    <form class="secondary-actions" method="post" action="${AUTHORIZATION_PATH}?action=logout">
      <button class="text-button" type="submit">切换账号</button>
    </form>` : ''
  return document(`<section class="account-panel connected-panel">
    <div class="authorization-confirmation">
      <div class="confirmation-symbol">${lock}</div>
      <h2>${error ? '无法完成授权' : '确认授权'}</h2>
      ${identity}
      ${message ? `<p class="authorization-client${error ? ' notice error' : ''}"${error ? ' role="alert"' : ''}>${escapeHtml(message)}</p>` : ''}
      ${actions}
    </div>
  </section>`)
}

/**
 * @param {URL} callback Validated client callback with the issued OAuth response parameters.
 * @returns {string} Success document that sends the OAuth response to the client.
 */
export function authorizationSuccess(callback) {
  return document(`<section class="account-panel connected-panel">
    <div class="authorization-confirmation">
      <div class="confirmation-symbol confirmation-symbol--success" aria-hidden="true">${check}</div>
      <h2>授权成功</h2>
    </div>
  </section>`, { callback })
}
