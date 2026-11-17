/** Local WeKnora catalog, classification and account grants. */
import { createHash } from 'node:crypto'

export const knowledgeSchema = `
  CREATE TABLE knowledge_connection (
    id INTEGER PRIMARY KEY CHECK (id = 1), config TEXT NOT NULL
  ) STRICT;
  -- Keep the stores column for databases shared with earlier plugin builds.
  CREATE TABLE knowledge_libraries (
    id TEXT PRIMARY KEY, source TEXT NOT NULL, remote_id TEXT NOT NULL, name TEXT NOT NULL,
    active INTEGER NOT NULL CHECK (active IN (0, 1)), stores TEXT,
    UNIQUE (source, remote_id)
  ) STRICT;
  CREATE INDEX knowledge_libraries_source ON knowledge_libraries(source, active, name, id);
  CREATE TABLE user_knowledge_grants (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    library_id TEXT NOT NULL REFERENCES knowledge_libraries(id),
    can_search INTEGER NOT NULL CHECK (can_search IN (0, 1)), PRIMARY KEY (user_id, library_id)
  ) STRICT;
  CREATE TABLE role_knowledge_grants (
    role_name TEXT NOT NULL REFERENCES roles(name) ON DELETE CASCADE,
    library_id TEXT NOT NULL REFERENCES knowledge_libraries(id),
    can_search INTEGER NOT NULL CHECK (can_search IN (0, 1)), PRIMARY KEY (role_name, library_id)
  ) STRICT;
  PRAGMA user_version = 8;
`

/** Identify a catalog by its WeKnora address and workspace, independent of key rotation. */
export const knowledgeSource = ({ baseUrl, tenantId }) =>
  createHash('sha256').update(JSON.stringify([baseUrl, tenantId])).digest('hex')

/** Bind prepared catalog and grant operations to the account database. */
export function openKnowledgeStore(db, transaction) {
  const connection = db.prepare('SELECT config FROM knowledge_connection WHERE id = 1')
  const catalog = db.prepare(`
    SELECT id, name, active
    FROM knowledge_libraries WHERE source = ? AND instr(lower(name), lower(?)) > 0
    ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?
  `)
  const select = db.prepare(`
    SELECT active FROM knowledge_libraries WHERE source = ? AND id = ?
  `)
  const upsert = db.prepare(`
    INSERT INTO knowledge_libraries(id,source,remote_id,name,active) VALUES (?,?,?,?,1)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, active=1
  `)
  const allowed = db.prepare(`
    WITH grants AS (
      SELECT library_id, can_search FROM user_knowledge_grants WHERE user_id = ?
      UNION ALL
      SELECT g.library_id, g.can_search
      FROM user_roles ur JOIN role_knowledge_grants g ON g.role_name = ur.role_name WHERE ur.user_id = ?
    )
    SELECT k.id, k.name, k.remote_id AS remoteId, MAX(g.can_search) AS canSearch
    FROM grants g JOIN knowledge_libraries k ON k.id = g.library_id
    WHERE k.source = ? AND k.active = 1
      AND EXISTS (SELECT 1 FROM users WHERE id = ? AND enabled = 1)
    GROUP BY k.id ORDER BY k.name COLLATE NOCASE, k.id
  `)
  const grant = Object.fromEntries([['users', 'user_knowledge_grants', 'user_id'], ['roles', 'role_knowledge_grants', 'role_name']].map(([kind, table, key]) =>
    [kind, {
      list: db.prepare(`SELECT g.library_id AS id, g.can_search AS canSearch, k.name, k.active
        FROM ${table} g JOIN knowledge_libraries k ON k.id = g.library_id WHERE g.${key} = ? ORDER BY k.name, k.id LIMIT ? OFFSET ?`),
      available: db.prepare(`SELECT k.id, k.name
        FROM knowledge_libraries k
        WHERE k.source = ? AND k.active = 1 AND instr(lower(k.name), lower(?)) > 0
          AND NOT EXISTS (SELECT 1 FROM ${table} g WHERE g.${key} = ? AND g.library_id = k.id)
        ORDER BY k.name COLLATE NOCASE, k.id LIMIT ? OFFSET ?`),
      save: db.prepare(`INSERT INTO ${table}(${key},library_id,can_search) VALUES (?,?,?)
        ON CONFLICT(${key},library_id) DO UPDATE SET can_search=excluded.can_search`),
      remove: db.prepare(`DELETE FROM ${table} WHERE ${key} = ? AND library_id = ?`),
    }]))
  return {
    connection: () => JSON.parse(connection.get()?.config ?? 'null'),
    saveConnection: config => db.prepare('INSERT INTO knowledge_connection VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET config=excluded.config').run(JSON.stringify(config)),
    catalog: (source, limit, offset, search = '') => catalog.all(source, search, limit, offset),
    library: (source, id) => select.get(source, id),
    sync(source, libraries) {
      transaction(() => {
        db.prepare('UPDATE knowledge_libraries SET active=0 WHERE source=?').run(source)
        for (const item of libraries) {
          const id = createHash('sha256').update(JSON.stringify([source, item.id])).digest('hex')
          upsert.run(id, source, item.id, item.name)
        }
      })
    },
    allowed: (userId, source) => allowed.all(userId, userId, source, userId),
    grants: (kind, id, limit, offset) => grant[kind].list.all(id, limit, offset),
    grantable: (kind, id, source, limit, offset, search) => grant[kind].available.all(source, search, id, limit, offset),
    saveGrant: (kind, id, libraryId, canSearch) => grant[kind].save.run(id, libraryId, Number(canSearch)),
    revokeGrant: (kind, id, libraryId) => grant[kind].remove.run(id, libraryId),
  }
}
