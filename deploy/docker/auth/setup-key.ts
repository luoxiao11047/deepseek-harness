/** Private one-time installation codes for a publicly reachable initial setup. */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { closeSync, constants, fchmodSync, fstatSync, lstatSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'

const SETUP_KEY_BYTES = 32
const SETUP_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/u

/** Access to a setup code without exposing its value to the page or diagnostics. */
export interface SetupKey {
  /** Private file an operator reads on the server during first initialization. */
  readonly path: string
  /**
   * Check one submitted installation code.
   * @param value - untrusted form input.
   * @returns whether the code matches and has not been invalidated.
   */
  accepts(value: string): boolean
  /** Invalidate this owner and remove the file after the account has committed. */
  remove(): void
}

/**
 * Create a private setup code or reuse its existing value after a restart.
 * @param databasePath - account database whose private parent directory already exists.
 * @returns an owner that never reveals the code through its methods.
 */
export const createSetupKey = (databasePath: string): SetupKey => {
  const path = databasePath + '.setup-key'
  try {
    writeFileSync(path, randomBytes(SETUP_KEY_BYTES).toString('base64url') + '\n', { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
  }
  if (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink()) {
    throw new Error('Administrator setup code must be a private regular file')
  }
  const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  let code: string
  try {
    const file = fstatSync(descriptor)
    if (!file.isFile() || file.size < 43 || file.size > 44) throw new Error('Invalid administrator setup code file')
    fchmodSync(descriptor, 0o600)
    code = readFileSync(descriptor, 'utf8').replace(/\n$/u, '')
    if (!SETUP_KEY_PATTERN.test(code)) throw new Error('Invalid administrator setup code file')
  } finally {
    closeSync(descriptor)
  }
  let valid = true
  return {
    path,
    accepts: value => valid && SETUP_KEY_PATTERN.test(value) && timingSafeEqual(Buffer.from(value), Buffer.from(code)),
    remove: () => {
      valid = false
      try {
        unlinkSync(path)
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      }
    },
  }
}
