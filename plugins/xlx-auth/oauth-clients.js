/** Durable registrations for public MCP clients. */
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const MAX_CLIENTS = 4096
const MAX_REFRESH_GRANTS = 4096

/**
 * Keep client IDs stable across service restarts and resource toggles.
 * @param {string} filename Project-scoped registration database path.
 * @returns {object} Client lookups, registrations and close operation.
 */
export function openOAuthClients(filename) {
  const db = new DatabaseSync(filename)
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS clients (
        resource TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, redirects TEXT NOT NULL,
        PRIMARY KEY (resource, id), UNIQUE (resource, name, redirects)
      );
      CREATE TABLE IF NOT EXISTS refresh_grants (
        resource TEXT NOT NULL, digest TEXT NOT NULL, client_id TEXT NOT NULL,
        user_id INTEGER NOT NULL, username TEXT NOT NULL, account_key TEXT NOT NULL, expires_at INTEGER NOT NULL,
        PRIMARY KEY (resource, digest),
        FOREIGN KEY (resource, client_id) REFERENCES clients (resource, id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS refresh_grants_expiry ON refresh_grants(resource, expires_at);
    `)
    const find = db.prepare('SELECT id, name, redirects FROM clients WHERE resource = ? AND id = ?')
    const existing = db.prepare('SELECT id, name, redirects FROM clients WHERE resource = ? AND name = ? AND redirects = ?')
    const insert = db.prepare(`
      INSERT OR IGNORE INTO clients (resource, id, name, redirects)
      SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM clients) < ?
    `)
    const client = row => row && ({
      id: row.id,
      name: row.name,
      redirectUris: JSON.parse(row.redirects),
      grants: ['authorization_code'],
    })
    const deleteExpired = db.prepare('DELETE FROM refresh_grants WHERE resource = ? AND expires_at <= ?')
    const addRefresh = db.prepare(`
      INSERT INTO refresh_grants(resource, digest, client_id, user_id, username, account_key, expires_at)
      SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM refresh_grants WHERE resource = ?) < ?
    `)
    const readRefresh = db.prepare(`
      SELECT client_id AS clientId, user_id AS userId, username, account_key AS accountKey, expires_at AS expiresAt
      FROM refresh_grants WHERE resource = ? AND digest = ? AND expires_at > ?
    `)
    const consumeRefresh = db.prepare('DELETE FROM refresh_grants WHERE resource = ? AND digest = ? AND expires_at > ?')
    return {
      get: (resource, id) => client(find.get(resource, id)),
      add(resource, name, redirects) {
        const text = JSON.stringify(redirects)
        const previous = existing.get(resource, name, text)
        if (previous) return client(previous)
        insert.run(resource, randomBytes(24).toString('base64url'), name, text, MAX_CLIENTS)
        return client(existing.get(resource, name, text))
      },
      saveRefresh(resource, digest, clientId, user, expiresAt) {
        deleteExpired.run(resource, Date.now())
        return addRefresh.run(resource, digest, clientId, user.id, user.username, user.accountKey, expiresAt, resource, MAX_REFRESH_GRANTS).changes === 1
      },
      lookupRefresh: (resource, digest) => readRefresh.get(resource, digest, Date.now()),
      consumeRefresh: (resource, digest) => consumeRefresh.run(resource, digest, Date.now()).changes === 1,
      close: () => db.close(),
    }
  } catch (error) {
    db.close()
    throw error
  }
}
