/** Standalone browser consent page for the local DSH account. */
import { AUTHORIZATION_PAGE_CSP, authorizationConfirmation } from './authorization-page.js'

/**
 * Show a consent form for one verified client or an error with no redirect.
 * @param {object} res Node response.
 * @param {number} status HTTP status.
 * @param {string} message Supplemental instructions or an error.
 * @param {object} [consent] Validated client, local account and authorization request.
 */
export function showConsent(res, status, message, consent) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'same-origin',
    'content-security-policy': consent
      ? AUTHORIZATION_PAGE_CSP.replace("form-action 'self'", "form-action 'self' " + consent.callback.origin)
      : AUTHORIZATION_PAGE_CSP,
  })
  res.end(authorizationConfirmation({ ...consent, message, error: !consent }))
}
