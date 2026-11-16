/** Read the XLX Doris store directory through its MySQL endpoint. */
import mysql from 'mysql2/promise'
import { z } from 'zod'

const EXITED_STORE_STATE = '00'
const PAGE_SIZE = 20
const storeId = z.string().min(1).max(50).refine(value => value.trim() === value)
/** A bounded batch of business store IDs submitted for verification. */
export const storeIds = z.array(storeId).min(1).max(100)
/** One business store ID, kept as text. */
export const storeKey = storeId
/** A physical row key used exclusively for directory paging. */
export const directoryCursor = z.string().regex(/^[1-9][0-9]{0,18}$/)

const options = z.strictObject({
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535).default(9030),
  database: z.string().min(1),
  username: z.string().min(1),
  passwordRef: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
  tls: z.boolean().default(true),
  timeoutMs: z.number().int().min(1000).max(30000).default(5000),
})

const active = "f.data_id IS NOT NULL AND f.data_id <> '' AND (f.state IS NULL OR f.state <> ?)"
const directoryColumns = 'f.id, f.data_id, f.franchisee_name, f.address, f.franchisee_code'
const details = `
  , latest AS (
    SELECT e.franchisee_id, e.cashier_system_name, e.store_operation_status, e.store_type,
      ROW_NUMBER() OVER (
        PARTITION BY e.franchisee_id ORDER BY COALESCE(e.update_time, e.create_time) DESC, e.id DESC
      ) AS row_num
    FROM mds_franchisee_extend e
    JOIN candidates c ON c.id = e.franchisee_id
  )
  SELECT c.id AS cursorId, c.data_id AS storeId, l.cashier_system_name AS storeName,
    c.franchisee_name AS franchiseeName, c.address, c.franchisee_code AS storeCode,
    l.store_operation_status AS operationStatus, l.store_type AS storeType
  FROM candidates c LEFT JOIN latest l ON l.franchisee_id = c.id AND l.row_num = 1
  ORDER BY c.id
`

const displayStore = ({ storeId: id, storeName, franchiseeName, address, storeCode }) => ({
  storeId: storeId.parse(typeof id === 'number' && Number.isSafeInteger(id) ? String(id) : id),
  storeName: storeName || franchiseeName || String(id),
  franchiseeName: franchiseeName ?? '',
  address: address ?? '',
  storeCode: String(storeCode ?? ''),
})

const businessStore = row => ({
  ...displayStore(row),
  operationStatus: row.operationStatus ?? null,
  storeType: row.storeType ?? null,
})

/**
 * Validate the optional source configuration. Missing credentials are reported when the directory is used.
 * @param {unknown} raw Optional connection settings from database.json.
 * @param {(ref: string) => Promise<{value: string} | undefined>} resolveCredential Credential provider.
 * @returns {object | undefined} Search and grant verification operations.
 */
export function createStoreDirectory(raw, resolveCredential) {
  if (raw === undefined) return undefined
  const config = options.safeParse(raw)
  if (!config.success) throw new Error('xlx-auth: invalid database.json settings')
  const { host, port, database, username, passwordRef, tls, timeoutMs } = config.data
  const run = async (sql, params, signal) => {
    signal.throwIfAborted()
    const credential = await resolveCredential(passwordRef)
    signal.throwIfAborted()
    if (!credential?.value) return { error: 'store-credentials' }
    let connection
    const cancel = () => connection?.destroy()
    try {
      connection = await mysql.createConnection({
        host, port, database, user: username, password: credential.value, connectTimeout: timeoutMs,
        multipleStatements: false, supportBigNumbers: true, bigNumberStrings: true,
        ...(tls ? { ssl: { rejectUnauthorized: true } } : {}),
      })
      signal.addEventListener('abort', cancel, { once: true })
      signal.throwIfAborted()
      const [rows] = await connection.execute({ sql, timeout: timeoutMs }, params)
      return { rows }
    } catch (error) {
      signal.throwIfAborted()
      return { error: 'store-directory-unavailable' }
    } finally {
      signal.removeEventListener('abort', cancel)
      connection?.destroy()
    }
  }

  return {
    async page(search, after, signal) {
      const filter = search ? ` AND (LOCATE(?, f.data_id) > 0 OR LOCATE(?, f.franchisee_name) > 0
        OR LOCATE(?, f.franchisee_code) > 0 OR LOCATE(?, f.address) > 0)` : ''
      const result = await run(`
        WITH candidates AS (
          SELECT ${directoryColumns} FROM mds_franchisee f
          WHERE ${active} AND f.id > CAST(? AS BIGINT)${filter}
          ORDER BY f.id LIMIT ${PAGE_SIZE + 1}
        )${details}
      `, [EXITED_STORE_STATE, after ?? '0', ...(search ? [search, search, search, search] : [])], signal)
      if (result.error) return result
      const rows = result.rows.slice(0, PAGE_SIZE)
      return { items: rows.map(displayStore), next: result.rows.length > PAGE_SIZE
        ? directoryCursor.parse(String(rows.at(-1).cursorId)) : null }
    },
    async verify(ids, signal) {
      const placeholders = ids.map(() => '?').join(', ')
      const result = await run(`
        WITH candidates AS (
          SELECT ${directoryColumns} FROM mds_franchisee f
          WHERE ${active} AND f.data_id IN (${placeholders})
          LIMIT ${ids.length + 1}
        )${details}
      `, [EXITED_STORE_STATE, ...ids], signal)
      if (result.error) return result
      const items = result.rows.map(businessStore)
      const found = new Set(items.map(item => item.storeId))
      return items.length === ids.length && ids.every(id => found.has(id))
        ? { items } : { error: 'store-unavailable' }
    },
  }
}
