/** Own one durable, serialized MCP store conversation per account. */
import { DatabaseSync } from 'node:sqlite'

/**
 * Keep MCP storefront chat history available across host restarts.
 * @param {string} filename Plugin-owned SQLite file.
 * @param {object} store Account session ownership lookup.
 * @param {Function} resume Resolve the saved ordinary DSH session.
 * @returns {object} A serialized access operation and disposer.
 */
export function openStoreConversations(filename, store, resume) {
  const db = new DatabaseSync(filename)
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS conversations (
        user_id INTEGER NOT NULL PRIMARY KEY, username TEXT NOT NULL, session_id TEXT NOT NULL
      )
    `)
    const lookup = db.prepare('SELECT username, session_id FROM conversations WHERE user_id = ?')
    const save = db.prepare(`INSERT INTO conversations (user_id, username, session_id) VALUES (?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET username=excluded.username, session_id=excluded.session_id`)
    const active = new Map()
    let closed = false
    const resolve = async (account, create) => {
      const saved = lookup.get(account.id)
      if (saved?.username === account.username && store.sessionUserId(saved.session_id) === account.id) {
        const resolved = await resume(saved.session_id)
        if (!('error' in resolved)) return { sessionId: saved.session_id }
        if (resolved.error.code !== 'session/not-found') throw resolved.error
      }
      const created = await create()
      if (store.sessionUserId(created.sessionId) !== account.id) throw new Error('MCP conversation owner mismatch')
      save.run(account.id, account.username, created.sessionId)
      return created
    }
    return {
      async run(account, create, perform) {
        if (closed) return { kind: 'assistant_unavailable' }
        if (active.has(account.id)) return { kind: 'assistant_busy' }
        let session
        const work = Promise.resolve().then(() => perform(() => session ??= resolve(account, create)))
        active.set(account.id, work)
        try {
          return await work
        } finally {
          active.delete(account.id)
        }
      },
      async close() {
        closed = true
        await Promise.allSettled(active.values())
        db.close()
      },
    }
  } catch (error) {
    db.close()
    throw error
  }
}
