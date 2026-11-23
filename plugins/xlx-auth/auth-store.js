/** Own local credentials, role grants and gateway login sessions in an independent SQLite database. */
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { ADMIN_ROLE } from './config.js'
import { knowledgeSchema, openKnowledgeStore } from './knowledge-store.js'

const scryptAsync = promisify(scrypt)
const derive = (password, salt) => scryptAsync(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 40 * 1024 * 1024 })
const dummySalt = randomBytes(16)
const dummyHash = randomBytes(64)
const SCHEMA_VERSION = 10
const schema = `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash BLOB NOT NULL CHECK (length(password_hash) = 64),
    password_salt BLOB NOT NULL CHECK (length(password_salt) = 16),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
  ) STRICT;
  CREATE TABLE roles (
    name TEXT PRIMARY KEY,
    use_harness INTEGER NOT NULL CHECK (use_harness IN (0, 1)),
    manage_accounts INTEGER NOT NULL CHECK (manage_accounts IN (0, 1))
  ) STRICT;
  CREATE TABLE user_roles (
    user_id INTEGER NOT NULL REFERENCES users(id),
    role_name TEXT NOT NULL REFERENCES roles(name),
    PRIMARY KEY (user_id, role_name)
  ) STRICT;
  CREATE INDEX user_roles_by_role ON user_roles(role_name, user_id);
  CREATE TABLE logins (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    audience TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    UNIQUE (user_id, audience)
  ) STRICT;
  CREATE INDEX logins_by_expiry ON logins(expires_at);
  PRAGMA user_version = 1;
`

const account = `
  SELECT u.id, u.username, u.nickname, u.enabled, u.password_hash, u.password_salt,
    EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.name = ur.role_name
      WHERE ur.user_id = u.id AND r.use_harness = 1) AS useHarness,
    EXISTS (SELECT 1 FROM user_roles ur
      WHERE ur.user_id = u.id AND ur.role_name = ?) AS manageAccounts
  FROM users u
  WHERE u.deleted_at IS NULL
`

const ownershipSchema = `
  CREATE TABLE user_workspaces (
    user_id INTEGER PRIMARY KEY REFERENCES users(id), workspace_id TEXT NOT NULL UNIQUE,
    directory TEXT NOT NULL UNIQUE
  ) STRICT;
  CREATE TABLE user_sessions (
    session_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id)
  ) STRICT;
  CREATE INDEX user_sessions_by_user ON user_sessions(user_id, session_id);
  PRAGMA user_version = 2;
`
const teamGrantsSchema = `
  ALTER TABLE roles ADD COLUMN team_members TEXT
    CHECK (team_members IS NULL OR json_type(team_members) = 'array');
  PRAGMA user_version = 3;
`
const storeGrantsSchema = `
  CREATE TABLE user_store_grants (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    store_id TEXT NOT NULL,
    store_name TEXT NOT NULL,
    franchisee_name TEXT NOT NULL,
    address TEXT NOT NULL,
    store_code TEXT NOT NULL,
    granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    granted_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, store_id)
  ) STRICT;
  PRAGMA user_version = 4;
`
const STORE_PAGE_SIZE = 20
const roleStoreGrantsSchema = `
  CREATE TABLE role_store_grants (
    role_name TEXT NOT NULL REFERENCES roles(name) ON DELETE CASCADE,
    store_id TEXT NOT NULL,
    store_name TEXT NOT NULL,
    franchisee_name TEXT NOT NULL,
    address TEXT NOT NULL,
    store_code TEXT NOT NULL,
    granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    granted_at INTEGER NOT NULL,
    PRIMARY KEY (role_name, store_id)
  ) STRICT;
  PRAGMA user_version = 5;
`
const roleDisplayNameSchema = `
  ALTER TABLE roles ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
  UPDATE roles SET display_name = name;
  CREATE INDEX roles_by_display_name ON roles(display_name COLLATE NOCASE);
  PRAGMA user_version = 6;
`
const retiredAccountSchema = `
  ALTER TABLE users ADD COLUMN deleted_at INTEGER;
  PRAGMA user_version = 9;
`
const userNicknameSchema = `
  ALTER TABLE users ADD COLUMN nickname TEXT;
  PRAGMA user_version = ${SCHEMA_VERSION};
`
const ownedWorkspaceNames = `
  SELECT u.id, u.nickname, w.workspace_id AS workspaceId, w.directory
  FROM user_workspaces w JOIN users u ON u.id = w.user_id
  WHERE u.deleted_at IS NULL
`
const USER_ROLE = 'user'
const LEGACY_MEMBER_ROLE = 'member'

function migrateDefaultUserRole(db) {
  const hasRole = db.prepare('SELECT 1 FROM roles WHERE name = ?')
  if (!hasRole.get(USER_ROLE)) {
    if (hasRole.get(LEGACY_MEMBER_ROLE)) {
      db.prepare(`
        INSERT INTO roles (name, display_name, use_harness, manage_accounts, team_members)
        SELECT ?, CASE WHEN display_name = name THEN ? ELSE display_name END, use_harness, manage_accounts, team_members
        FROM roles WHERE name = ?
      `).run(USER_ROLE, USER_ROLE, LEGACY_MEMBER_ROLE)
      db.prepare('UPDATE user_roles SET role_name = ? WHERE role_name = ?').run(USER_ROLE, LEGACY_MEMBER_ROLE)
      db.prepare('UPDATE role_store_grants SET role_name = ? WHERE role_name = ?').run(USER_ROLE, LEGACY_MEMBER_ROLE)
      db.prepare('DELETE FROM roles WHERE name = ?').run(LEGACY_MEMBER_ROLE)
    } else {
      db.prepare('INSERT INTO roles (name, display_name, use_harness, manage_accounts) VALUES (?, ?, 1, 0)')
        .run(USER_ROLE, USER_ROLE)
    }
  }
  db.exec('PRAGMA user_version = 7')
}

function roleTeamMembers(role) {
  if (role.team_members !== null) return JSON.parse(role.team_members)
  return role.name === ADMIN_ROLE ? null : []
}

function nicknameOf({ id, nickname }) {
  return nickname ?? `用户 ${id}`
}

function workspaceName(row) {
  return { userId: row.id, workspaceId: row.workspaceId, directory: row.directory, nickname: nicknameOf(row) }
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex')
}

/**
 * Check password length before entering the bounded password derivation pool.
 * @param {unknown} password Candidate supplied by a user or operator.
 * @returns {boolean} Whether its length matches the browser's 6–256 character bounds.
 */
export function validPassword(password) {
  return typeof password === 'string' && password.length >= 6 && password.length <= 256
}

/**
 * Generate a fresh salt and derive the credential stored for an account.
 * @param {string} password Validated password.
 * @returns {Promise<{salt: Buffer, hash: Buffer}>} Credential material.
 */
export async function passwordRecord(password) {
  const salt = randomBytes(16)
  return { salt, hash: await derive(password, salt, 64) }
}

/**
 * Open the authorization database and bootstrap the administrator account when there are no accounts.
 * @param {object} config Database path and bootstrap username.
 * @returns {Promise<object>} Database operations and the close function.
 */
export async function openAuthStore(config) {
  const db = new DatabaseSync(config.database)
  function transaction(run) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = run()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function requireAdmin() {
    return Boolean(
      db
        .prepare(
          `
      SELECT 1 FROM users u JOIN user_roles ur ON ur.user_id = u.id
      WHERE u.enabled = 1 AND ur.role_name = ? LIMIT 1
    `,
        )
        .get(ADMIN_ROLE),
    )
  }

  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON')
    transaction(() => {
      const { user_version: version } = db.prepare('PRAGMA user_version').get()
      if (version === 0) db.exec(schema)
      else if (version < 1 || version > SCHEMA_VERSION) throw new Error('xlx-auth: unsupported authorization database version')
      if (version < 2) db.exec(ownershipSchema)
      if (version < 3) db.exec(teamGrantsSchema)
      if (version < 4) db.exec(storeGrantsSchema)
      if (version < 5) db.exec(roleStoreGrantsSchema)
      if (version < 6) db.exec(roleDisplayNameSchema)
      if (version < 7) migrateDefaultUserRole(db)
      if (version < 8) db.exec(knowledgeSchema)
      if (version < 9) db.exec(retiredAccountSchema)
      if (version < SCHEMA_VERSION) db.exec(userNicknameSchema)
    })
    if (!db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
      const password = process.env.DSH_XLX_BOOTSTRAP_PASSWORD
        ?? (config.bootstrapPasswordFile ? (await readFile(config.bootstrapPasswordFile, 'utf8')).trim() : undefined)
      if (!validPassword(password))
        throw new Error('xlx-auth: set DSH_XLX_BOOTSTRAP_PASSWORD to 6–256 characters for the first startup')
      const { hash, salt } = await passwordRecord(password)
      transaction(() => {
        if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) return
        const { lastInsertRowid } = db
          .prepare('INSERT INTO users (username, password_hash, password_salt, enabled) VALUES (?, ?, ?, 1)')
          .run(config.bootstrapUser, hash, salt)
        db.prepare('INSERT INTO roles (name, display_name, use_harness, manage_accounts) VALUES (?, ?, 1, 1)').run(
          ADMIN_ROLE, ADMIN_ROLE,
        )
        db.prepare('INSERT INTO user_roles (user_id, role_name) VALUES (?, ?)').run(lastInsertRowid, ADMIN_ROLE)
      })
    }
    if (!requireAdmin()) throw new Error('xlx-auth: no enabled administrator exists')
  } catch (error) {
    db.close()
    throw error
  }

  const find = db.prepare(account + ' AND u.username = ?')
  const userByName = db.prepare('SELECT id, enabled FROM users WHERE username = ? AND deleted_at IS NULL')
  const oauthPasswordSalt = db.prepare('SELECT password_salt FROM users WHERE id = ? AND enabled = 1')
  const roleByName = db.prepare('SELECT name AS id, 1 AS enabled FROM roles WHERE name = ?')
  const storeTables = {
    users: { table: 'user_store_grants', key: 'user_id', find: userByName },
    roles: { table: 'role_store_grants', key: 'role_name', find: roleByName },
  }
  const storeStatements = Object.fromEntries(Object.entries(storeTables).map(([kind, { table, key, find }]) => [kind, {
    table, key, find,
    list: db.prepare(`
    SELECT store_id AS storeId, store_name AS storeName, franchisee_name AS franchiseeName,
      address, store_code AS storeCode
    FROM ${table} WHERE ${key} = ? AND store_id > ?
    ORDER BY store_id LIMIT ?
    `),
    remove: db.prepare(`DELETE FROM ${table} WHERE ${key} = ? AND store_id = ?`),
    count: db.prepare(`SELECT count(*) AS total FROM ${table} WHERE ${key} = ?`),
  }]))
  const effectiveAccess = db.prepare(`
    SELECT 1 FROM users u WHERE u.id = ? AND u.enabled = 1 AND NOT EXISTS (
      SELECT 1 FROM json_each(?) s
      WHERE NOT EXISTS (SELECT 1 FROM user_store_grants d WHERE d.user_id = u.id AND d.store_id = s.value)
        AND NOT EXISTS (SELECT 1 FROM user_roles ur JOIN role_store_grants r ON r.role_name = ur.role_name
          WHERE ur.user_id = u.id AND r.store_id = s.value)
    )
  `)
  const effectiveStoreCount = db.prepare(`
    SELECT count(*) AS total FROM (
      SELECT store_id FROM user_store_grants WHERE user_id = ?
      UNION
      SELECT r.store_id FROM user_roles ur JOIN role_store_grants r ON r.role_name = ur.role_name
      WHERE ur.user_id = ?
    )
  `)
  const effectiveStores = db.prepare(`
    WITH grants AS (
      SELECT d.store_id, d.store_name FROM user_store_grants d JOIN users u ON u.id = d.user_id
      WHERE u.id = ? AND u.enabled = 1 AND d.store_id > ?
      UNION ALL
      SELECT r.store_id, r.store_name FROM user_roles ur JOIN users u ON u.id = ur.user_id
      JOIN role_store_grants r ON r.role_name = ur.role_name
      WHERE u.id = ? AND u.enabled = 1 AND r.store_id > ?
    )
    SELECT store_id AS storeId, min(store_name) AS storeName FROM grants
    GROUP BY store_id ORDER BY store_id LIMIT ?
  `)
  const enabledHarnessAccount = db.prepare(`
    SELECT a.id, a.username, a.nickname, (
      a.manageAccounts
      OR EXISTS (SELECT 1 FROM user_store_grants d WHERE d.user_id = a.id)
      OR EXISTS (
        SELECT 1 FROM user_roles ur JOIN role_store_grants r ON r.role_name = ur.role_name
        WHERE ur.user_id = a.id
      )
    ) AS hasMcpStoreAccess
    FROM (${account}) a
    WHERE a.username = ? AND a.enabled = 1 AND a.useHarness = 1
  `)
  const byLogin = db.prepare(`
    SELECT l.expires_at, a.id, a.username, a.nickname, a.enabled, a.useHarness, a.manageAccounts
    FROM logins l JOIN (${account}) a ON a.id = l.user_id
    WHERE l.token_hash = ? AND l.audience = ? AND l.expires_at > ?
  `)
  const sessionOwner = db.prepare('SELECT user_id FROM user_sessions WHERE session_id = ?')
  const ownedSessionRoles = db.prepare(`
    SELECT r.name, r.team_members FROM users u
    JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.name = ur.role_name
    WHERE u.id = ? AND u.enabled = 1 AND EXISTS (
      SELECT 1 FROM user_roles gr JOIN roles g ON g.name = gr.role_name
      WHERE gr.user_id = u.id AND (g.use_harness = 1 OR g.name = ?)
    )
  `)
  const adminTeamRole = db.prepare('SELECT name, team_members FROM roles WHERE name = ?')
  const byWorkspaceUser = db.prepare(ownedWorkspaceNames + ' AND w.user_id = ?')
  const pageWorkspaceUsers = db.prepare(ownedWorkspaceNames + ' AND w.user_id > ? ORDER BY w.user_id LIMIT ?')

  return {
    knowledge: openKnowledgeStore(db, transaction),
    sessionUserId: id => sessionOwner.get(id)?.user_id,
    storeTarget: (kind, name) => storeStatements[kind].find.get(name),
    countStores: (kind, id) => kind === 'users'
      ? effectiveStoreCount.get(id, id).total : storeStatements[kind].count.get(id).total,
    storeGrants(kind, id, after) {
      const rows = storeStatements[kind].list.all(id, after, STORE_PAGE_SIZE + 1)
      const items = rows.slice(0, STORE_PAGE_SIZE)
      return { items, next: rows.length > STORE_PAGE_SIZE ? items.at(-1).storeId : null }
    },
    grantStores(kind, id, actorId, items) {
      const { table, key } = storeStatements[kind]
      const values = items.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ')
      const now = Date.now()
      const result = db.prepare(`
        INSERT INTO ${table}
          (${key}, store_id, store_name, franchisee_name, address, store_code, granted_by, granted_at)
        VALUES ${values} ON CONFLICT (${key}, store_id) DO NOTHING
      `).run(...items.flatMap(item => [id, item.storeId, item.storeName, item.franchiseeName,
        item.address, item.storeCode, actorId, now]))
      return Number(result.changes)
    },
    revokeStore: (kind, id, storeId) => Number(storeStatements[kind].remove.run(id, storeId).changes),
    canAccessStores(sessionId, ids) {
      const owner = sessionOwner.get(sessionId)
      return Boolean(owner && ids.length && effectiveAccess.get(owner.user_id, JSON.stringify(ids)))
    },
    businessRoles(userId) {
      return ownedSessionRoles.all(userId, ADMIN_ROLE).map(role => ({
        code: role.name, members: roleTeamMembers(role),
      }))
    },
    sessionHasBusinessRole(sessionId, code, memberId) {
      const owner = sessionOwner.get(sessionId)
      return Boolean(owner && ownedSessionRoles.all(owner.user_id, ADMIN_ROLE)
        .some(role => role.name === code && roleTeamMembers(role)?.includes(memberId)))
    },
    businessStores(userId, after, limit) {
      return effectiveStores.all(userId, after, userId, after, limit)
    },
    canUseBusinessStores(userId, ids) {
      return Boolean(ids.length && effectiveAccess.get(userId, JSON.stringify(ids)))
    },
    storesForSession(sessionId, after) {
      const owner = sessionOwner.get(sessionId)
      const rows = owner ? effectiveStores.all(owner.user_id, after, owner.user_id, after, STORE_PAGE_SIZE + 1) : []
      const items = rows.slice(0, STORE_PAGE_SIZE)
      return { items, next: rows.length > STORE_PAGE_SIZE ? items.at(-1).storeId : null }
    },
    enabledHarnessAccount(username) {
      const user = enabledHarnessAccount.get(ADMIN_ROLE, username)
      if (user) return { ...user, nickname: nicknameOf(user), hasMcpStoreAccess: Boolean(user.hasMcpStoreAccess) }
    },
    oauthAccountKey(id) {
      const row = oauthPasswordSalt.get(id)
      if (row) return createHash('sha256').update(row.password_salt).digest('base64url')
    },
    workspace(userId) {
      return db.prepare('SELECT workspace_id AS id, directory FROM user_workspaces WHERE user_id = ?').get(userId)
    },
    workspaceNickname(userId) {
      const row = byWorkspaceUser.get(userId)
      if (row) return workspaceName(row)
    },
    workspaceNicknames(afterUserId) {
      return pageWorkspaceUsers.all(afterUserId, STORE_PAGE_SIZE).map(workspaceName)
    },
    assignWorkspace(userId, workspaceId, directory) {
      db.prepare(
        'INSERT INTO user_workspaces (user_id, workspace_id, directory) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET workspace_id = excluded.workspace_id, directory = excluded.directory',
      ).run(userId, workspaceId, directory)
    },
    recordSession(header) {
      const owner = header.parentSession
        ? db.prepare('SELECT user_id FROM user_sessions WHERE session_id = ?').get(header.parentSession)
        : db.prepare('SELECT user_id FROM user_workspaces WHERE directory = ?').get(header.cwd ?? '')
      if (owner)
        db.prepare('INSERT OR IGNORE INTO user_sessions (session_id, user_id) VALUES (?, ?)').run(
          header.id,
          owner.user_id,
        )
    },
    sessions(userId) {
      return db
        .prepare('SELECT session_id FROM user_sessions WHERE user_id = ?')
        .all(userId)
        .map((row) => row.session_id)
    },
    teamMemberIdsForSession(sessionId) {
      const owner = sessionOwner.get(sessionId)
      const rows = owner ? ownedSessionRoles.all(owner.user_id, ADMIN_ROLE) : adminTeamRole.all(ADMIN_ROLE)
      const grants = new Set()
      for (const row of rows) {
        const members = roleTeamMembers(row)
        if (members === null) return null
        for (const id of members) grants.add(id)
      }
      return grants
    },
    async authenticate(username, password) {
      const candidate = find.get(ADMIN_ROLE, username)
      const result = await derive(password, candidate?.password_salt ?? dummySalt, 64)
      const latest = find.get(ADMIN_ROLE, username)
      if (
        !timingSafeEqual(result, candidate?.password_hash ?? dummyHash) ||
        !latest?.enabled ||
        !timingSafeEqual(result, latest.password_hash)
      )
        return
      return latest
    },
    createLogin(userId, audience, expiresAt) {
      const token = randomBytes(32).toString('base64url')
      transaction(() => {
        db.prepare('DELETE FROM logins WHERE expires_at <= ? OR (user_id = ? AND audience = ?)').run(
          Date.now(),
          userId,
          audience,
        )
        db.prepare('INSERT INTO logins (token_hash, user_id, audience, expires_at) VALUES (?, ?, ?, ?)').run(
          hashToken(token),
          userId,
          audience,
          expiresAt,
        )
      })
      return token
    },
    lookup(token, audience) {
      if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) return
      const hash = hashToken(token)
      const user = byLogin.get(ADMIN_ROLE, hash, audience, Date.now())
      if (user?.enabled)
        return {
          id: user.id,
          username: user.username,
          nickname: nicknameOf(user),
          useHarness: Boolean(user.useHarness),
          manageAccounts: Boolean(user.manageAccounts),
          expiresAt: user.expires_at,
        }
    },
    logout(token, audience) {
      db.prepare('DELETE FROM logins WHERE token_hash = ? AND audience = ?').run(hashToken(token), audience)
    },
    summary() {
      return {
        users: db.prepare('SELECT count(*) AS total FROM users WHERE deleted_at IS NULL').get().total,
        roles: db.prepare('SELECT count(*) AS total FROM roles').get().total,
      }
    },
    page(kind, { search, after, enabled, limit }) {
      const users = kind === 'users'
      // Identifiers come only from the route's closed users/roles choice.
      const table = users ? 'users' : 'roles'
      const name = users ? 'username' : 'name'
      const filters = users ? ['deleted_at IS NULL'] : []
      const values = []
      if (search) {
        const code = search.toLowerCase()
        const codeRange = `(${name} >= ? AND ${name} < ?)`
        values.push(code, code + '\u{10FFFF}')
        if (users) filters.push(codeRange)
        else {
          filters.push(`(${codeRange} OR (display_name COLLATE NOCASE >= ? AND display_name COLLATE NOCASE < ?))`)
          values.push(search, search + '\u{10FFFF}')
        }
      }
      if (users && enabled !== '') {
        filters.push('enabled = ?')
        values.push(Number(enabled))
      }
      const where = filters.length ? `WHERE ${filters.join(' AND ')}` : ''
      const total = db.prepare(`SELECT count(*) AS total FROM ${table} ${where}`).get(...values).total
      const columns = users ? 'id, username, nickname, enabled' : 'name, display_name, use_harness, team_members'
      const rows = db
        .prepare(`SELECT ${columns} FROM ${table} ${where ? `${where} AND` : 'WHERE'} ${name} > ? ORDER BY ${name} LIMIT ?`)
        .all(...values, after, limit + 1)
      const more = rows.length > limit
      const visible = rows.slice(0, limit)
      const rolesByUser = new Map()
      const storesByUser = new Map()
      if (users && visible.length) {
        const ids = visible.map(row => row.id)
        const placeholders = ids.map(() => '?').join(',')
        const grants = db
          .prepare(
            `SELECT ur.user_id, ur.role_name, r.display_name FROM user_roles ur JOIN roles r ON r.name = ur.role_name
            WHERE ur.user_id IN (${placeholders}) ORDER BY ur.user_id, ur.role_name`,
          )
          .all(...ids)
        for (const grant of grants) {
          const roles = rolesByUser.get(grant.user_id) ?? []
          roles.push([grant.role_name, grant.display_name])
          rolesByUser.set(grant.user_id, roles)
        }
        const counts = db.prepare(`
          WITH effective AS (
            SELECT user_id, store_id FROM user_store_grants WHERE user_id IN (${placeholders})
            UNION
            SELECT ur.user_id, r.store_id FROM user_roles ur JOIN role_store_grants r ON r.role_name = ur.role_name
            WHERE ur.user_id IN (${placeholders})
          )
          SELECT user_id, count(*) AS total FROM effective GROUP BY user_id
        `).all(...ids, ...ids)
        for (const row of counts) storesByUser.set(row.user_id, row.total)
      } else if (visible.length) {
        const roles = visible.map(row => row.name)
        const counts = db.prepare(`
          SELECT role_name, count(*) AS total FROM role_store_grants
          WHERE role_name IN (${roles.map(() => '?').join(',')}) GROUP BY role_name
        `).all(...roles)
        for (const row of counts) storesByUser.set(row.role_name, row.total)
      }
      return {
        items: visible.map(row => {
          if (!users) return { name: row.name, displayName: row.display_name, useHarness: Boolean(row.use_harness), manageAccounts: row.name === ADMIN_ROLE, teamMembers: roleTeamMembers(row), storeCount: storesByUser.get(row.name) ?? 0 }
          const roles = rolesByUser.get(row.id) ?? []
          return { username: row.username, nickname: nicknameOf(row), enabled: Boolean(row.enabled), roles: roles.map(([code]) => code), roleLabels: Object.fromEntries(roles), storeCount: storesByUser.get(row.id) ?? 0 }
        }),
        total,
        next: more ? visible.at(-1)[name] : null,
      }
    },
    list() {
      const roles = db.prepare('SELECT name, display_name, use_harness, team_members FROM roles ORDER BY name').all()
      const users = db.prepare('SELECT id, username, nickname, enabled FROM users WHERE deleted_at IS NULL ORDER BY username').all()
      const grants = db.prepare('SELECT user_id, role_name FROM user_roles ORDER BY role_name').all()
      const namesByUser = new Map()
      for (const grant of grants) {
        const names = namesByUser.get(grant.user_id) ?? []
        names.push(grant.role_name)
        namesByUser.set(grant.user_id, names)
      }
      return {
        roles: roles.map((r) => ({
          name: r.name,
          displayName: r.display_name,
          useHarness: Boolean(r.use_harness),
          manageAccounts: r.name === ADMIN_ROLE,
          teamMembers: roleTeamMembers(r),
        })),
        users: users.map((u) => ({
          username: u.username,
          nickname: nicknameOf(u),
          enabled: Boolean(u.enabled),
          roles: namesByUser.get(u.id) ?? [],
        })),
      }
    },
    saveRole(name, role) {
      return transaction(() => {
        const previous = db.prepare('SELECT use_harness FROM roles WHERE name = ?').get(name)
        if (role.create === true && previous) throw new CatalogError('duplicate-role')
        if (role.create === false && !previous) throw new CatalogError('unknown-role')
        db.prepare(
          `INSERT INTO roles (name, display_name, use_harness, manage_accounts, team_members) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (name) DO UPDATE SET use_harness = excluded.use_harness, manage_accounts = excluded.manage_accounts,
            display_name = COALESCE(?, roles.display_name),
            team_members = CASE WHEN ? THEN excluded.team_members ELSE roles.team_members END`,
        ).run(name, role.displayName ?? name, Number(role.useHarness), Number(name === ADMIN_ROLE),
          role.teamMembers == null ? null : JSON.stringify(role.teamMembers), role.displayName ?? null, Number(role.teamMembers !== undefined))
        if (!requireAdmin()) throw new CatalogError('last-administrator')
        if (previous && Boolean(previous.use_harness) !== role.useHarness) {
          db.prepare('DELETE FROM logins WHERE user_id IN (SELECT user_id FROM user_roles WHERE role_name = ?)').run(name)
        }
      })
    },
    saveUser(username, user, credential) {
      return transaction(() => {
        const existing = find.get(ADMIN_ROLE, username)
        if (!existing && !credential) throw new CatalogError('password-required')
        const roleExists = db.prepare('SELECT 1 FROM roles WHERE name = ?')
        if (user.roles.some((role) => !roleExists.get(role))) throw new CatalogError('unknown-role')
        const { hash, salt } = credential ?? { hash: existing.password_hash, salt: existing.password_salt }
        const { id } = db
          .prepare(
            `
          INSERT INTO users (username, password_hash, password_salt, enabled, nickname) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (username) DO UPDATE SET password_hash = excluded.password_hash,
            password_salt = excluded.password_salt, enabled = excluded.enabled,
            nickname = COALESCE(excluded.nickname, users.nickname) RETURNING id
        `,
          )
          .get(username, hash, salt, Number(user.enabled), user.nickname ?? null)
        db.prepare('DELETE FROM user_roles WHERE user_id = ?').run(id)
        const grant = db.prepare('INSERT INTO user_roles (user_id, role_name) VALUES (?, ?)')
        for (const role of user.roles) grant.run(id, role)
        if (!requireAdmin()) throw new CatalogError('last-administrator')
        db.prepare('DELETE FROM logins WHERE user_id = ?').run(id)
        return id
      })
    },
    close: () => db.close(),
  }
}

/** Rejected catalog mutation. The transaction was rolled back. */
export class CatalogError extends Error {}
