/** Account and role identifiers accepted by the project authorization API. */
export const ADMIN_ROLE = 'admin'

/** Public sign-in page for MCP users, with or without a pending authorization request. */
export const AUTHORIZATION_PATH = '/authorization/'

/**
 * @param {unknown} value Submitted role code.
 * @returns {boolean} Whether the role code is canonical.
 */
export function isRoleCode(value) {
  return typeof value === 'string' && /^[a-z][a-z0-9_-]{0,62}$/.test(value)
}

/**
 * @param {unknown} value Submitted login username.
 * @returns {boolean} Whether the username uses 1–63 canonical characters and starts with a lowercase letter or digit.
 */
export function isUsername(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,62}$/.test(value)
}

/**
 * @param {'users' | 'roles'} kind Account catalog addressed by the request.
 * @param {unknown} value Submitted username or role code.
 * @returns {boolean} Whether the identifier is valid for that catalog.
 */
export function isAccountIdentifier(kind, value) {
  return kind === 'users' ? isUsername(value) : isRoleCode(value)
}

/**
 * @param {unknown} value Submitted role display name.
 * @returns {boolean} Whether it fits the display name field.
 */
export function isRoleDisplayName(value) {
  return typeof value === 'string' && value.length <= 63 && value === value.trim()
    && /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _-]*$/u.test(value)
}

/**
 * @param {unknown} value Submitted public nickname.
 * @returns {boolean} Whether it fits a single-line nickname field.
 */
export function isUserNickname(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 63
    && value === value.trim() && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)
}
