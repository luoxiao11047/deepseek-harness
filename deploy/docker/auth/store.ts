/** SQLite accounts and digest-only browser sessions for the Docker deployment. */
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ADMIN_USERNAME, MAX_PASSWORD_BYTES } from './constants.ts'

const SCHEMA_VERSION = 1
const SALT_BYTES = 32
const HASH_BYTES = 64
const SCRYPT_COST = 32768
const SCRYPT_BLOCK_SIZE = 8
const SCRYPT_PARALLELISM = 3
const SCRYPT_MAX_MEMORY = 64 * 1024 * 1024
const SESSION_BYTES = 32
const MAX_USERNAME_LENGTH = 128
const SESSION_PATTERN = /^[A-Za-z0-9_-]{43}$/u

/** One persisted session, without its browser credential. */
export interface StoredSession {
  /** Exact account name owning the session. */
  readonly username: string
  /** Absolute expiry in Unix milliseconds. */
  readonly expiresAt: number
}

/** A newly issued credential delivered only to the browser. */
export interface IssuedSession extends StoredSession {
  /** Opaque browser credential whose digest is persisted. */
  readonly value: string
}

const derivePassword = (password: string, salt: Uint8Array): Promise<Buffer> => {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, HASH_BYTES, {
      N: SCRYPT_COST, r: SCRYPT_BLOCK_SIZE, p: SCRYPT_PARALLELISM, maxmem: SCRYPT_MAX_MEMORY,
    }, (error, value) => {
      if (error) reject(error)
      else resolve(value)
    })
  })
}

const digestSession = (value: string): string => createHash('sha256').update(value).digest('hex')

/** Prepared account queries and session revocation share one SQLite owner. */
export class AccountStore {
  private readonly database: DatabaseSync
  private readonly absentSalt = randomBytes(SALT_BYTES)
  private closed = false

  private constructor(database: DatabaseSync) {
    this.database = database
  }

  /**
   * Open or initialize a private account database, rejecting newer schemas.
   * @param path - absolute path in the dedicated account-state directory.
   * @returns an owner that must be closed after pending password checks settle.
   */
  static open(path: string): AccountStore {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    if (existsSync(path) && (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink())) {
      throw new Error('Password account database must be a regular file')
    }
    const database = new DatabaseSync(path)
    try {
      chmodSync(path, 0o600)
      database.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
      const version = database.prepare('PRAGMA user_version').get()?.user_version
      if (version !== 0 && version !== SCHEMA_VERSION) {
        throw new Error('Unsupported password account database schema')
      }
      if (version === 0) {
        database.exec(`
          BEGIN IMMEDIATE;
          CREATE TABLE accounts (
            username TEXT PRIMARY KEY NOT NULL,
            salt BLOB NOT NULL,
            password_hash BLOB NOT NULL
          );
          CREATE TABLE sessions (
            digest TEXT PRIMARY KEY NOT NULL,
            username TEXT NOT NULL REFERENCES accounts(username) ON DELETE CASCADE,
            expires_at INTEGER NOT NULL
          );
          CREATE INDEX sessions_expiry ON sessions(expires_at);
          PRAGMA user_version = 1;
          COMMIT;
        `)
      }
      database.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now())
      return new AccountStore(database)
    } catch (error) {
      database.close()
      throw error
    }
  }

  /** Whether an operator has provisioned at least one login account. */
  get hasAccounts(): boolean {
    return this.database.prepare('SELECT username FROM accounts LIMIT 1').get() !== undefined
  }

  /**
   * Create the administrator only while the database has no accounts.
   * @param password - manually supplied initial password, bounded by UTF-8 bytes.
   * @returns true when this call created admin; false when any account already exists.
   */
  async initializeAdmin(password: string): Promise<boolean> {
    if (password.length === 0 || Buffer.byteLength(password) > MAX_PASSWORD_BYTES) {
      throw new Error('Initial password exceeds provisioning limits')
    }
    if (this.hasAccounts) return false
    const salt = randomBytes(SALT_BYTES)
    const hash = await derivePassword(password, salt)
    try {
      this.database.exec('BEGIN IMMEDIATE')
      try {
        const occupied = this.hasAccounts
        if (!occupied) {
          this.database.prepare('INSERT INTO accounts (username, salt, password_hash) VALUES (?, ?, ?)')
            .run(ADMIN_USERNAME, salt, hash)
        }
        this.database.exec('COMMIT')
        return !occupied
      } catch (error) {
        this.database.exec('ROLLBACK')
        throw error
      }
    } finally {
      hash.fill(0)
    }
  }

  /**
   * Create or reset an account, atomically invalidating its existing sessions.
   * @param username - exact account name, at most 128 characters.
   * @param password - password supplied through the provisioning stdin channel.
   * @returns completion after the password hash and revocations commit.
   */
  async provision(username: string, password: string): Promise<void> {
    if (username.length === 0 || username.length > MAX_USERNAME_LENGTH || username.trim() !== username
      || password.length === 0 || Buffer.byteLength(password) > MAX_PASSWORD_BYTES) {
      throw new Error('Account name or password exceeds provisioning limits')
    }
    const salt = randomBytes(SALT_BYTES)
    const hash = await derivePassword(password, salt)
    this.database.exec('BEGIN IMMEDIATE')
    try {
      this.database.prepare(`INSERT INTO accounts (username, salt, password_hash) VALUES (?, ?, ?)
        ON CONFLICT(username) DO UPDATE SET salt = excluded.salt, password_hash = excluded.password_hash`).run(username, salt, hash)
      this.database.prepare('DELETE FROM sessions WHERE username = ?').run(username)
      this.database.exec('COMMIT')
    } catch (error) {
      this.database.exec('ROLLBACK')
      throw error
    } finally {
      hash.fill(0)
    }
  }

  /**
   * Verify a password, performing the same derivation for missing accounts.
   * @param username - untrusted login account.
   * @param password - untrusted password bounded before expensive derivation.
   * @returns true only when the stored salted hash matches.
   */
  async verify(username: string, password: string): Promise<boolean> {
    if (username.length > MAX_USERNAME_LENGTH || Buffer.byteLength(password) > MAX_PASSWORD_BYTES) return false
    const row = this.database.prepare('SELECT salt, password_hash FROM accounts WHERE username = ?').get(username)
    const salt = row?.salt
    const stored = row?.password_hash
    if (row !== undefined && (!(salt instanceof Uint8Array) || salt.length !== SALT_BYTES
      || !(stored instanceof Uint8Array) || stored.length !== HASH_BYTES)) {
      throw new Error('Password account database contains invalid credentials')
    }
    const derived = await derivePassword(password, salt instanceof Uint8Array ? salt : this.absentSalt)
    try {
      return stored instanceof Uint8Array && timingSafeEqual(derived, stored)
    } finally {
      derived.fill(0)
    }
  }

  /**
   * Issue a bounded-lifetime browser credential and persist only its digest.
   * @param username - account already verified by the login handler or trusted verifier.
   * @param lifetimeMs - positive absolute session duration in milliseconds.
   * @returns the browser credential and its absolute expiry.
   */
  createSession(username: string, lifetimeMs: number): IssuedSession {
    if (!Number.isSafeInteger(lifetimeMs) || lifetimeMs <= 0) throw new Error('Invalid browser session lifetime')
    const now = Date.now()
    this.database.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now)
    const value = randomBytes(SESSION_BYTES).toString('base64url')
    const expiresAt = now + lifetimeMs
    this.database.prepare('INSERT INTO sessions (digest, username, expires_at) VALUES (?, ?, ?)')
      .run(digestSession(value), username, expiresAt)
    return { value, username, expiresAt }
  }

  /**
   * Read a live session without accepting malformed or expired credentials.
   * @param value - opaque browser Cookie value.
   * @returns the owning account and expiry, or undefined when access is denied.
   */
  findSession(value: string): StoredSession | undefined {
    if (!SESSION_PATTERN.test(value)) return undefined
    const row = this.database.prepare(`SELECT s.username, s.expires_at FROM sessions s
      INNER JOIN accounts a ON a.username = s.username WHERE s.digest = ? AND s.expires_at > ?`)
      .get(digestSession(value), Date.now())
    if (row === undefined) return undefined
    if (typeof row.username !== 'string' || typeof row.expires_at !== 'number' || !Number.isSafeInteger(row.expires_at)) {
      throw new Error('Password account database contains an invalid session')
    }
    return { username: row.username, expiresAt: row.expires_at }
  }

  /**
   * Revoke one opaque browser credential.
   * @param value - browser credential, never written to logs or the database.
   */
  revokeSession(value: string): void {
    if (SESSION_PATTERN.test(value)) this.database.prepare('DELETE FROM sessions WHERE digest = ?').run(digestSession(value))
  }

  /** Close the database once its owner has settled all pending password checks. */
  close(): void {
    if (this.closed) return
    this.closed = true
    this.database.close()
  }
}
