/** Bounded MySQL reads using prepared values and explicit table and column grants. */
import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import mysql from 'mysql2/promise'
import type { RowDataPacket } from 'mysql2/promise'
import sqlParser from 'node-sql-parser'
import { MYSQL_IDENTIFIER, type MemberDatabase } from './capabilities.ts'

const parser = new sqlParser.Parser()
const SAFE_FUNCTIONS = new Set(['ABS', 'AVG', 'CEIL', 'CEILING', 'COALESCE', 'CONCAT', 'COUNT', 'DATE', 'DATE_FORMAT', 'DATEDIFF', 'DAY', 'FLOOR', 'IF', 'IFNULL', 'LOWER', 'MAX', 'MIN', 'MONTH', 'NULLIF', 'ROUND', 'SUM', 'TRIM', 'UPPER', 'YEAR'])
const SUPPORTED_JOINS = new Set(['INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN'])
const STORE_PARAMETER = '?/*XLX-STORE*/'
const MAX_QUERY_STORES = 100
type SqlValue = string | number | boolean | null
type AccountStoreAccess = Pick<Context['xlxProjectAccounts'], 'canAccessStores' | 'storesForSession'>
const validStoreId = (id: string): boolean => id.length > 0 && id.length <= 50 && id === id.trim()

/** Build the column grant for a named physical table. */
const approvedColumns = (database: MemberDatabase, table: string): string[] =>
  database.tables.includes(table) && Object.hasOwn(database.columns, table) ? database.columns[table]! : []

/** Quote only approved physical identifiers for a server-owned relation. */
const quoteIdentifier = (value: string): string => {
  if (!MYSQL_IDENTIFIER.test(value)) throw new ToolArgsError(['Invalid physical table or column identifier'])
  return `\`${value}\``
}

/** Mark only server-generated placeholders so SELECT and JOIN parameters keep their order. */
const markStoreParameters = (value: unknown): void => {
  if (!value || typeof value !== 'object') return
  if ('type' in value && value.type === 'origin' && 'value' in value && value.value === '?') value.value = STORE_PARAMETER
  for (const child of Object.values(value)) markStoreParameters(child)
}

/**
 * Validate a single SELECT and bound its output without changing its filters or grouping.
 * @param sql - Model or administrator supplied SQL.
 * @param database - Allowed tables, columns and row budget.
 * @param stores - Authorized business store IDs, or omitted for validating an example.
 * @returns Canonical SQL, positional parameter count and a binder that inserts the store values in SQL order.
 */
export const prepareRead = (sql: string, database: MemberDatabase, stores?: readonly string[]): {
  sql: string; parameters: number; bind(values: readonly SqlValue[]): SqlValue[]
} => {
  if (sql.length > 32000 || /\/\*|--|#|;|@/.test(sql)) throw new Error('Use one SELECT without comments, variables or statement separators')
  if (/['"]/.test(sql)) throw new Error('Bind text and date values with ?; use backticks for identifiers')
  const ast = parser.astify(sql, { database: 'MySQL' })
  if (Array.isArray(ast) || ast.type !== 'select' || ast.with || ast._next) throw new Error('Use one SELECT without CTEs or UNION')
  if (!Array.isArray(ast.columns)) throw new Error('Select explicit columns; COUNT(*) is supported')
  if (!Array.isArray(ast.from) || !ast.from.length) throw new Error('Select from a configured physical table')
  const sources = new Map<string, Set<string>>()
  for (const [index, source] of ast.from.entries()) {
    if (!('table' in source) || !MYSQL_IDENTIFIER.test(source.table) || (source.db && source.db !== database.database) || source.schema) throw new Error('Use physical tables in this connection’s database')
    if (index && (!('join' in source) || !SUPPORTED_JOINS.has(source.join) || !source.on || source.using)) throw new Error('Join configured tables with an explicit ON condition')
    const alias = source.as || source.table
    if (!MYSQL_IDENTIFIER.test(alias) || sources.has(alias.toLowerCase())) throw new Error('Use distinct table aliases')
    const columns = approvedColumns(database, source.table)
    if (!columns.length) throw new Error('SQL refers to a table without approved columns')
    sources.set(alias.toLowerCase(), new Set(columns.map(column => column.toLowerCase())))
  }
  let parameters = 0
  const inspect = (node: unknown, countStar = false): void => {
    if (Array.isArray(node)) { node.forEach(item => inspect(item)); return }
    if (!node || typeof node !== 'object') return
    const object = Object.fromEntries<unknown>(Object.entries(node))
    if (object.as != null && (typeof object.as !== 'string' || !MYSQL_IDENTIFIER.test(object.as))) throw new Error('Use simple names for SQL aliases')
    if (object.type === 'select' && node !== ast) throw new Error('Subqueries are not supported')
    if (object.type === 'column_ref') {
      if (object.db != null && object.db !== database.database) throw new Error('SQL column belongs to another database')
      const allowed = typeof object.table === 'string' ? sources.get(object.table.toLowerCase()) : sources.size === 1 ? sources.values().next().value : undefined
      if (typeof object.column !== 'string' || !allowed?.has(object.column.toLowerCase())) throw new Error('Use approved columns and qualify column names in joins')
    }
    if (object.type === 'star' && !countStar) throw new Error('Select explicit columns; COUNT(*) is supported')
    if (object.type === 'into' || object.locking_read || object.assign || object.type === 'var' || object.type === 'set' || object.options || object.over || object.window) throw new Error('SQL must be read-only without locks, output files, query modifiers, windows or assignments')
    if (object.type === 'function' || object.type === 'aggr_func') {
      const functionName = typeof object.name === 'string' ? object.name : JSON.stringify(object.name)
      const names = typeof object.name === 'string' ? [object.name] : [...functionName.matchAll(/"value":"([^"]+)"/g)].map(match => match[1] ?? '')
      if (names.length !== 1 || !SAFE_FUNCTIONS.has((names[0] ?? '').toUpperCase())) throw new Error('SQL function is not in the supported read-only function list')
    }
    if (object.type === 'origin') {
      if (object.value !== '?') throw new Error('Unsupported SQL expression')
      parameters++
    }
    if (object.type === 'aggr_func' && object.name === 'COUNT' && object.args && typeof object.args === 'object') {
      for (const [key, value] of Object.entries(object.args)) inspect(value, key === 'expr')
      for (const [key, value] of Object.entries(object)) if (key !== 'args') inspect(value)
      return
    }
    for (const value of Object.values(object)) inspect(value)
  }
  inspect(ast)
  // A fixed cap is applied only to the result count; existing OFFSET and smaller limits survive.
  const limit = ast.limit
  if (limit) {
    if (limit.value.some(item => item.type !== 'number' || typeof item.value !== 'number' || !Number.isSafeInteger(item.value) || item.value < 0)) throw new Error('LIMIT requires nonnegative integer literals')
    const count = limit.seperator === 'offset' ? limit.value[0] : limit.value.at(-1)
    if (!count || typeof count.value !== 'number') throw new Error('LIMIT requires a literal count')
    count.value = Math.min(count.value, database.maxRows)
    const offset = limit.seperator === 'offset' ? limit.value[1] : limit.value.length > 1 ? limit.value[0] : undefined
    if (offset && Number(offset.value) > 10000) throw new Error('Use cursor pagination instead of a deep OFFSET')
  } else ast.limit = { seperator: '', value: [{ type: 'number', value: database.maxRows }] }
  if (!stores) return { sql: parser.sqlify(ast, { database: 'MySQL' }), parameters, bind: values => [...values] }
  if (!stores.length) throw new ToolArgsError(['Choose authorized stores before querying'])
  const placeholders = stores.map(() => '?').join(', ')
  const exactPlaceholders = stores.map(() => 'CAST(? AS BINARY)').join(', ')
  const storeValues: string[] = []
  ast.from = ast.from.map(source => {
    if (!('table' in source)) throw new ToolArgsError(['Store filters require physical tables'])
    const column = Object.hasOwn(database.storeColumns ?? {}, source.table) ? database.storeColumns?.[source.table] : undefined
    const columns = approvedColumns(database, source.table)
    if (!column || !columns.includes(column)) throw new ToolArgsError([`Configure the store ID column for ${source.table} before querying it`])
    const projected = columns.map(quoteIdentifier).join(', ')
    const storeColumn = quoteIdentifier(column)
    const relation = `SELECT ${projected} FROM ${quoteIdentifier(database.database)}.${quoteIdentifier(source.table)} WHERE ${storeColumn} IN (${placeholders}) AND CAST(${storeColumn} AS BINARY) IN (${exactPlaceholders})`
    const template = parser.astify(relation, { database: 'MySQL' })
    if (Array.isArray(template) || template.type !== 'select') throw new Error('Failed to assemble a scoped table read')
    markStoreParameters(template.where)
    storeValues.push(...stores, ...stores)
    const join = 'join' in source ? { join: source.join, on: source.on } : {}
    return { expr: { ast: template }, as: source.as || source.table, parentheses: true, ...join }
  })
  const rendered = parser.sqlify(ast, { database: 'MySQL' })
  const parametersInOrder = [...rendered.matchAll(/\?(?:\/\*XLX-STORE\*\/)?/g)].map(match => match[0] === STORE_PARAMETER)
  if (parametersInOrder.filter(Boolean).length !== storeValues.length ||
    parametersInOrder.length - storeValues.length !== parameters) throw new Error('Failed to bind scoped query parameters')
  return {
    sql: rendered.replaceAll(STORE_PARAMETER, '?'),
    parameters,
    bind(values) {
      let storeIndex = 0
      let valueIndex = 0
      return parametersInOrder.map(scoped => scoped ? storeValues[storeIndex++]! : values[valueIndex++]!)
    },
  }
}

/**
 * Register a private database tool; abort and drain requests before releasing its context.
 * @param ctx - The member's scoped plugin context.
 * @param databases - Accepted connection definitions; credentials resolve at each operation.
 * @param accounts - Reads the live authorization service before queries and before returning results.
 */
export const installDatabaseTools = (ctx: Context, databases: MemberDatabase[], accounts: () => AccountStoreAccess | undefined): void => {
  if (!databases.length) return
  const lifecycle = new AbortController()
  const pending = new Set<Promise<unknown>>()
  const explained = new Set<string>()
  const tool = defineTool({
    name: 'team_database',
    description: 'Use this teammate’s private MySQL connections. stores lists the session’s authorized stores. catalog lists approved tables, columns and SQL examples. schema reads approved columns and indexes. For reads, inspect the plan with explain before calling query with the same SQL, values and store IDs. The server limits every table to the selected authorized stores. Qualify columns in joins and use explicit ON. Results are capped.',
    parameters: {
      action: { type: 'string', enum: ['catalog', 'schema', 'test', 'stores', 'explain', 'query'], required: true },
      connection: { type: 'string', description: 'Connection id from catalog.' },
      table: { type: 'string', description: 'An approved table for schema inspection.' },
      sql: { type: 'string', description: 'Read-only SELECT; bind values through ?.' },
      values: { type: 'string', description: 'JSON array of scalar parameter values, in positional order. Defaults to [].' },
      storeIds: { type: 'array', items: { type: 'string' }, description: 'For explain and query, select 1–100 store IDs from stores. Use strings to preserve the full ID.' },
      afterStore: { type: 'string', description: 'For stores, pass the previous result’s next cursor to read the next page.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { result: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.result }],
    },
    execute: (args, exec) => {
      const work = (async () => {
        const signal = AbortSignal.any([exec.signal, lifecycle.signal])
        signal.throwIfAborted()
        const session = exec.agent?.id
        if (args.action === 'stores') {
          const access = accounts()
          if (!session || !access) throw new ToolArgsError(['Store access requires a project account session'])
          if (args.afterStore !== undefined && !validStoreId(args.afterStore)) throw new ToolArgsError(['Use the previous stores result’s next cursor'])
          return { result: JSON.stringify(access.storesForSession(session, args.afterStore ?? '')) }
        }
        if (args.action === 'catalog') return { result: JSON.stringify(databases.map(({ id, name, database, tables, columns, storeColumns, maxRows, examples }) => ({
          id, name, database, tables: tables.filter(table => columns[table]?.length && Object.hasOwn(columns, table)),
          columns, storeColumns: storeColumns ?? {}, maxRows, examples,
        }))) }
        const config = databases.find(item => item.id === args.connection)
        if (!config) throw new Error('Choose a connection from team_database catalog')
        let sql = 'SELECT 1 AS connected'
        let values: SqlValue[] = []
        let fingerprint = ''
        let schemaColumns: string[] = []
        let storeIds: string[] = []
        const authorize = () => {
          if (!session || !accounts()?.canAccessStores(session, storeIds)) {
            throw new ToolArgsError(['Store access denied. Select authorized store IDs from the stores action.'])
          }
        }
        if (args.action === 'schema') {
          schemaColumns = args.table ? approvedColumns(config, args.table) : []
          if (!args.table || !schemaColumns.length) throw new Error('Choose a table with approved columns')
          const placeholders = schemaColumns.map(() => '?').join(', ')
          sql = `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, COLUMN_COMMENT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME IN (${placeholders}) ORDER BY ORDINAL_POSITION`
          values = [config.database, args.table, ...schemaColumns]
        } else if (args.action === 'explain' || args.action === 'query') {
          const requested = args.storeIds ?? []
          if (!requested.length || requested.length > MAX_QUERY_STORES || !requested.every(validStoreId)) {
            throw new ToolArgsError(['Provide 1–100 valid store IDs from the stores action'])
          }
          storeIds = [...new Set(requested)].sort()
          authorize()
          const read = prepareRead(args.sql ?? '', config, storeIds)
          const parsed: unknown = JSON.parse(args.values ?? '[]')
          if (!Array.isArray(parsed) || !parsed.every((value: unknown) => value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)))) throw new Error('SQL values must be a JSON array of scalar values')
          values = parsed
          if (values.length !== read.parameters) throw new Error('The number of bound values does not match SQL placeholders')
          values = read.bind(values)
          fingerprint = createHash('sha256').update(JSON.stringify([config.id, read.sql, values])).digest('hex')
          if (args.action === 'query' && !explained.has(fingerprint)) throw new Error('Run explain with the same SQL and values, inspect the plan, then query')
          sql = args.action === 'explain' ? `EXPLAIN ${read.sql}` : read.sql
        }
        const credential = await ctx.credentials.resolve(credentialRef(config.passwordRef))
        if (!credential) throw new Error('Database password reference is not configured. Store it in Credentials, then retry.')
        signal.throwIfAborted()
        let connection: mysql.Connection | undefined
        const abort = () => connection?.destroy()
        try {
          connection = await mysql.createConnection({
            host: config.host, port: config.port, database: config.database, user: config.username, password: credential.value,
            connectTimeout: config.timeoutMs, multipleStatements: false, supportBigNumbers: true, bigNumberStrings: true,
            dateStrings: true, ...config.tls ? { ssl: { rejectUnauthorized: true } } : {},
          })
          signal.addEventListener('abort', abort, { once: true })
          signal.throwIfAborted()
          await connection.execute({ sql: 'SET SESSION max_execution_time = ?', timeout: config.timeoutMs }, [config.timeoutMs])
          await connection.query({ sql: 'START TRANSACTION READ ONLY', timeout: config.timeoutMs })
          if (storeIds.length) authorize()
          const [rows] = await connection.execute<RowDataPacket[]>({ sql, timeout: config.timeoutMs }, values)
          if (storeIds.length) authorize()
          let indexes: RowDataPacket[] | undefined
          if (args.action === 'schema') {
            const [statistics] = await connection.execute<RowDataPacket[]>({ sql: 'SELECT INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME, CARDINALITY FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY INDEX_NAME, SEQ_IN_INDEX', timeout: config.timeoutMs }, values.slice(0, 2))
            const allowed = new Set(schemaColumns.map(column => column.toLowerCase()))
            const excluded = new Set(statistics.filter(row => typeof row['COLUMN_NAME'] !== 'string' || !allowed.has(row['COLUMN_NAME'].toLowerCase())).map(row => row['INDEX_NAME']))
            indexes = statistics.filter(row => !excluded.has(row['INDEX_NAME']))
          }
          if (args.action === 'explain') {
            if (explained.size >= 64) explained.clear()
            explained.add(fingerprint)
          }
          const result = JSON.stringify({ rows, ...indexes ? { indexes } : {}, rowLimit: config.maxRows, mayBeTruncated: args.action === 'query' && rows.length >= config.maxRows })
          if (result.length > DATABASE_RESULT_BYTES) throw new Error('Database result exceeds the response budget. Select fewer fields or a smaller page.')
          return { result }
        } catch (error) {
          signal.throwIfAborted()
          if (error instanceof ToolArgsError) throw error
          // Driver messages can contain hosts, users and SQL values; report only an enumerated diagnostic.
          const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
          const reason = ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ER_ACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR', 'ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_QUERY_TIMEOUT', 'PROTOCOL_SEQUENCE_TIMEOUT'].includes(code) ? code : 'QUERY_FAILED'
          throw new Error(`Database operation failed (${reason}). Check the connection, credentials, approved tables and SQL; do not assume a result was returned.`)
        } finally {
          signal.removeEventListener('abort', abort)
          connection?.destroy()
        }
      })()
      pending.add(work)
      return work.finally(() => pending.delete(work))
    },
  })
  ctx.effect(() => ctx.tools.register(tool), 'xlx-team: private database tools')
  ctx.effect(() => async () => {
    lifecycle.abort()
    await Promise.allSettled(pending)
  }, 'xlx-team: drain database reads')
}

const DATABASE_RESULT_BYTES = 256 * 1024
