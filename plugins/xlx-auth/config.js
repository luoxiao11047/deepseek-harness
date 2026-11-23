/** Account and role identifiers accepted by the project authorization API. */
export const ADMIN_ROLE = 'admin'

/** Public sign-in page for MCP users, with or without a pending authorization request. */
export const AUTHORIZATION_PATH = '/authorization/'

/**
 * @param {unknown} value Submitted username or role code.
 * @returns {boolean} Whether the identifier is canonical.
 */
export function isKey(value) {
  return typeof value === 'string' && /^[a-z][a-z0-9_-]{0,62}$/.test(value)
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
