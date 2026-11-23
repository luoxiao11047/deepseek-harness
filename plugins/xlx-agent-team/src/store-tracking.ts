/** Verify order ownership before querying the member's dedicated 快递100 MCP server. */
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import mysql, { type RowDataPacket } from 'mysql2/promise'
import { z } from 'zod'
import { parseStringMap, type MemberDatabase, type MemberMcp } from './capabilities.ts'

/** Model-facing entry point for store-scoped shipment tracking. */
export const STORE_TRACKING_TOOL = 'team_store_tracking'
const providerHost = 'https://api.kuaidi100.com'
const providerPath = '/mcp/streamable'
const waybillPattern = /^[A-Za-z0-9][A-Za-z0-9-]{2,79}$/
const credentialTemplate = /\$\{credential:([A-Za-z_][A-Za-z0-9_]*)\}/g
const defaultDays = 15
const dayMs = 86_400_000
const pageSize = 10
const datePattern = /^\d{4}-\d{2}-\d{2}$/
const cursorSchema = z.object({
  createdAt: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/),
  id: z.union([z.string().regex(/^\d{1,20}$/), z.number().int().safe().nonnegative()]),
})
const requiredColumns = {
  mds_franchisee: ['id', 'data_id', 'franchisee_name'],
  km_order: ['ecshop', 'order_id', 'user_name', 'waybill', 'dly_corp_code', 'dly_corp_name'],
  km_order_child: ['ecshop', 'order_id', 'waybill', 'dly_corp_code', 'dly_corp_name'],
}
const listColumns = ['id', 'order_create_time', 'trade_status']
// Search all owners for each waybill, since applying store grants here would hide collisions.
const ownershipSql = (requests: string) => `
WITH requested AS (${requests}), packages AS (
  SELECT r.request_id, o.ecshop, o.order_id, o.waybill, o.dly_corp_code, o.dly_corp_name, o.user_name
  FROM requested r JOIN km_order o ON o.waybill = r.waybill
  UNION ALL
  SELECT r.request_id, c.ecshop, c.order_id, c.waybill, c.dly_corp_code, c.dly_corp_name, o.user_name
  FROM requested r JOIN km_order_child c ON c.waybill = r.waybill
  LEFT JOIN km_order o ON c.ecshop = o.ecshop AND c.order_id = o.order_id AND c.ecshop <> ''
), owners AS (
  SELECT p.request_id, p.ecshop, p.order_id, p.waybill, p.dly_corp_code, p.dly_corp_name, p.user_name,
         f.id AS franchisee_id, f.data_id AS store_id, f.franchisee_name,
         ROW_NUMBER() OVER (PARTITION BY p.request_id ORDER BY p.order_id, f.id) AS match_number
  FROM packages p LEFT JOIN mds_franchisee f ON p.user_name = f.franchisee_name
)
SELECT request_id, ecshop, order_id, waybill, dly_corp_code, dly_corp_name, user_name, franchisee_id, store_id, franchisee_name
FROM owners WHERE match_number <= 3
`

const orderOwner = z.object({
  ecshop: z.string().nullable(),
  order_id: z.string().min(1),
  waybill: z.string(),
  dly_corp_code: z.string().nullish(),
  dly_corp_name: z.string().nullish(),
  user_name: z.string().min(1),
  franchisee_id: z.union([z.string(), z.number().int().safe()]),
  store_id: z.string().min(1),
  franchisee_name: z.string().min(1),
})
const directoryRow = z.object({
  store_id: z.string(),
  franchisee_name: z.string().min(1),
  duplicate_id: z.null(),
})
const orderRow = z.object({
  id: cursorSchema.shape.id,
  ecshop: z.string().nullable(),
  order_id: z.string().min(1),
  user_name: z.string().min(1),
  order_create_time: cursorSchema.shape.createdAt,
  trade_status: z.string().nullable(),
  waybill: z.string().nullable(),
  dly_corp_name: z.string().nullable(),
  amount: z.union([z.string(), z.number().finite()]).nullable(),
})
type DateRange = { startDate: string; endDate: string }
type OrderCursor = z.infer<typeof cursorSchema>
type OrderIdentity = { ecshop: string | null; order_id: string; storeId: string }
const traceRow = z.object({
  time: z.string().max(64),
  status: z.string().max(120).optional(),
  context: z.string().max(1000),
})
const traceData = z.object({
  kuaidiNum: z.string(),
  kuaidiCom: z.string().max(80),
  kuaidiName: z.string().max(160),
  state: z.string().max(120),
  data: z.array(traceRow).min(1).max(200),
})

const matchesBinding = (server: MemberMcp): boolean => {
  if (!server.enabled || server.name !== 'kuaidi100' || server.transport !== 'streamable-http') return false
  const url = URL.parse(server.url)
  return Boolean(url && url.origin === providerHost && url.pathname === providerPath &&
    !url.username && !url.password && !url.hash && [...url.searchParams.keys()].every(key => key === 'key'))
}

const withOrderDatabase = async <T>(
  ctx: Context, database: MemberDatabase, signal: AbortSignal, read: (connection: mysql.Connection) => Promise<T>,
): Promise<T | { kind: 'database_unavailable' }> => {
  const credential = await ctx.credentials.resolve(credentialRef(database.passwordRef))
  signal.throwIfAborted()
  if (!credential) return { kind: 'database_unavailable' } as const
  let connection: mysql.Connection | undefined
  const abort = () => connection?.destroy()
  try {
    connection = await mysql.createConnection({
      host: database.host, port: database.port, database: database.database, user: database.username, password: credential.value,
      connectTimeout: database.timeoutMs, multipleStatements: false, supportBigNumbers: true, bigNumberStrings: true, dateStrings: true,
      ...(database.tls ? { ssl: { rejectUnauthorized: true } } : {}),
    })
    signal.addEventListener('abort', abort, { once: true })
    signal.throwIfAborted()
    return await read(connection)
  } catch (error) {
    signal.throwIfAborted()
    return { kind: 'database_unavailable' } as const
  } finally {
    signal.removeEventListener('abort', abort)
    connection?.destroy()
  }
}

const verifyOwnership = (rows: RowDataPacket[], waybill: string, stores: ReadonlySet<string>, expected?: OrderIdentity) => {
  const owners = z.array(orderOwner).min(1).max(2).safeParse(rows)
  if (!owners.success) return { kind: 'store_forbidden' } as const
  const [first] = owners.data
  if (!first || !stores.has(first.store_id) || (!first.ecshop && owners.data.length !== 1) || (expected &&
      (first.ecshop !== expected.ecshop || first.order_id !== expected.order_id || first.store_id !== expected.storeId)) ||
    owners.data.some(row =>
      row.waybill !== waybill || row.user_name !== row.franchisee_name || row.store_id !== first.store_id ||
      row.franchisee_id !== first.franchisee_id || row.ecshop !== first.ecshop || row.order_id !== first.order_id ||
      row.dly_corp_code !== first.dly_corp_code || row.dly_corp_name !== first.dly_corp_name)) return { kind: 'store_forbidden' } as const
  return { kind: 'verified', carrier: { code: first.dly_corp_code?.trim().toLowerCase(), name: first.dly_corp_name?.trim() } } as const
}

const findOwners = async (connection: mysql.Connection, timeout: number, waybills: string[]) => {
  const grouped = new Map<string, RowDataPacket[]>()
  if (!waybills.length) return grouped
  const unique = [...new Set(waybills)]
  const requests = unique.map(() => 'SELECT ? AS request_id, ? AS waybill').join(' UNION ALL ')
  const [rows] = await connection.execute<RowDataPacket[]>(
    { sql: ownershipSql(requests), timeout }, unique.flatMap((waybill, index) => [index, waybill]),
  )
  for (const row of rows) {
    const waybill = unique[Number(row.request_id)]
    if (!waybill) throw new Error('Unknown waybill request')
    const group = grouped.get(waybill)
    if (group) group.push(row)
    else grouped.set(waybill, [row])
  }
  return grouped
}

const resolveRange = (startDate?: string, endDate?: string): DateRange => {
  const localDate = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
  const day = Date.parse(localDate)
  const dateAt = (offset: number) => new Date(day + offset * dayMs).toISOString().slice(0, 10)
  if (startDate === undefined && endDate === undefined) return { startDate: dateAt(1 - defaultDays), endDate: dateAt(1) }
  const valid = (value: string | undefined): value is string => value !== undefined && datePattern.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
  if (!valid(startDate) || !valid(endDate) || startDate >= endDate) {
    throw new ToolArgsError(['Use a valid startDate and a later exclusive endDate in YYYY-MM-DD format.'])
  }
  return { startDate, endDate }
}

const listOrders = async (
  connection: mysql.Connection, timeout: number, stores: ReadonlySet<string>, range: DateRange, canReadAmount: boolean,
  cursor?: OrderCursor,
) => {
  const placeholders = [...stores].map(() => '?').join(', ')
  const [directory] = await connection.execute<RowDataPacket[]>({
    sql: `SELECT f.data_id AS store_id, f.franchisee_name, other.id AS duplicate_id
          FROM mds_franchisee f
          LEFT JOIN mds_franchisee other ON other.franchisee_name = f.franchisee_name AND other.id <> f.id
          WHERE f.data_id IN (${placeholders}) LIMIT ${stores.size + 1}`,
    timeout,
  }, [...stores])
  const named = z.array(directoryRow).safeParse(directory)
  if (!named.success || named.data.length !== stores.size ||
    new Set(named.data.map(row => row.store_id)).size !== stores.size ||
    named.data.some(row => !stores.has(row.store_id))) return { kind: 'store_forbidden' } as const
  const names = new Map(named.data.map(row => [row.franchisee_name, row.store_id]))
  const before = cursor ? ' AND (order_create_time < ? OR (order_create_time = ? AND id < ?))' : ''
  const [rows] = await connection.execute<RowDataPacket[]>({
    sql: `SELECT id, ecshop, order_id, user_name, order_create_time, trade_status, waybill, dly_corp_name,
                 ${canReadAmount ? 'final_fee' : 'NULL'} AS amount
          FROM km_order
          WHERE user_name IN (${placeholders}) AND order_create_time >= ? AND order_create_time < ?${before}
          ORDER BY order_create_time DESC, id DESC LIMIT ${pageSize + 1}`,
    timeout,
  }, [
    ...names.keys(), range.startDate + ' 00:00:00', range.endDate + ' 00:00:00',
    ...(cursor ? [cursor.createdAt, cursor.createdAt, cursor.id] : []),
  ])
  const parsed = z.array(orderRow).safeParse(rows)
  if (!parsed.success) return { kind: 'database_unavailable' } as const
  const orders = parsed.data.slice(0, pageSize).flatMap(row => {
    const storeId = names.get(row.user_name)
    return storeId ? [{
      storeId, orderId: row.order_id, createdAt: row.order_create_time,
      tradeStatus: row.trade_status, waybill: row.waybill, carrier: row.dly_corp_name, amount: row.amount,
      identity: { storeId, ecshop: row.ecshop, order_id: row.order_id },
    }] : []
  })
  const last = parsed.data[pageSize - 1]
  const next = rows.length > pageSize && last
    ? JSON.stringify({ createdAt: last.order_create_time, id: last.id })
    : null
  return { kind: 'orders', orders, next } as const
}

const readTrace = async (
  ctx: Context, server: MemberMcp, waybill: string,
  phone: string | undefined, carrier: { code: string | undefined; name: string | undefined }, authorized: () => boolean, signal: AbortSignal,
) => {
  const headers = new Headers()
  const resolve = async (template: string): Promise<string> => {
    let value = template
    for (const [token, ref] of template.matchAll(credentialTemplate)) {
      const credential = await ctx.credentials.resolve(credentialRef(ref!))
      if (!credential?.value) throw new ToolContextUnavailableError('Tracking credential is unavailable')
      value = value.replaceAll(token, () => credential.value)
    }
    return value
  }
  for (const [name, value] of Object.entries(parseStringMap(server.headers))) headers.set(name, await resolve(value))
  const url = new URL(server.url)
  const key = url.searchParams.get('key')
  if (key !== null) url.searchParams.set('key', await resolve(key))
  headers.set('responseFormat', 'json')
  const client = new Client({ name: 'dsh-store-tracking', version: '1.0.0' }, { capabilities: {}, versionNegotiation: { mode: 'auto' } })
  const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers, redirect: 'error' } })
  try {
    signal.throwIfAborted()
    if (!authorized()) return { kind: 'store_forbidden' } as const
    await client.connect(transport, { signal })
    signal.throwIfAborted()
    if (!authorized()) return { kind: 'store_forbidden' } as const
    const reply = await client.callTool({
      name: 'query_trace', arguments: { kuaidiNum: waybill, responseFormat: 'json', ...(phone ? { phone } : {}) },
    }, { signal, timeout: server.timeoutMs })
    if (!authorized()) return { kind: 'store_forbidden' } as const
    const item = reply.content[0]
    const value: unknown = reply.structuredContent ??
      (reply.content.length === 1 && item?.type === 'text' && item.text.length <= 256_000 ? JSON.parse(item.text) : null)
    const envelope = z.object({ data: traceData }).safeParse(value)
    const direct = traceData.safeParse(value)
    const trace = envelope.success ? envelope.data.data : direct.success ? direct.data : undefined
    return reply.isError !== true && trace?.kuaidiNum === waybill &&
      ((carrier.code && trace.kuaidiCom.toLowerCase() === carrier.code) ||
        (carrier.name && trace.kuaidiName === carrier.name))
      ? { kind: 'completed', ...trace, data: [...trace.data].sort((left, right) => left.time.localeCompare(right.time)) } as const
      : { kind: 'tracking_unavailable' } as const
  } finally {
    await transport.close()
  }
}

/**
 * Register scoped tracking when the accepted member has a dedicated official binding and approved order columns.
 * @param ctx - The member plugin context that owns the tool and its outstanding requests.
 * @param servers - Member-only MCP configuration.
 * @param databases - Member-only read connection grants.
 * @param stores - Server-selected store IDs for this business request.
 * @param authorized - Live grant check for the executing child session.
 * @returns The exact registered tool, or undefined when the member has no approved tracking configuration.
 */
export const installStoreTracking = (
  ctx: Context, servers: MemberMcp[], databases: MemberDatabase[], stores: ReadonlySet<string>,
  authorized: (sessionId: SessionId) => boolean,
): ToolDefinition | undefined => {
  const server = servers.find(matchesBinding)
  const sources = databases.filter(database => database.enabled && Object.entries(requiredColumns).every(([table, columns]) =>
    database.tables.includes(table) && Object.hasOwn(database.columns, table) &&
    columns.every(column => database.columns[table]?.includes(column))))
  const [database] = sources
  if (!server || !database || sources.length !== 1) return
  const canList = listColumns.every(column => database.columns.km_order?.includes(column))
  const canReadAmount = database.columns.km_order?.includes('final_fee') ?? false
  const lifecycle = new AbortController()
  const tasks = new Set<Promise<{ result: string }>>()
  const tool = defineTool({
    name: STORE_TRACKING_TOOL,
    description: 'List orders in all selected stores, in pages by order creation time, with full tracking histories for verified waybills. With an exact waybill, return only its tracking history.',
    parameters: {
      waybill: { type: 'string', description: 'Exact shipment tracking number. Omit to list orders across the selected stores.' },
      startDate: { type: 'string', description: 'Inclusive Beijing calendar date, YYYY-MM-DD. Omit both dates for today and the preceding 14 days.' },
      endDate: { type: 'string', description: 'Exclusive Beijing calendar date, YYYY-MM-DD. Supply together with startDate.' },
      after: { type: 'string', description: 'Copy next from the previous page and its range dates. Continue until next is null.' },
      includeTracking: { type: 'boolean', description: 'Set false for orders only or to verify a waybill without fetching its trace.' },
      phoneSuffix: { type: 'string', description: 'Four phone digits supplied by the user when the carrier requires verification.' },
    },
    output: {
      schema: { type: 'object', properties: { result: { type: 'string', required: true } }, additionalProperties: false },
      render: (_args, value) => [{ type: 'text', text: value.result }],
    },
    execute: (args, exec) => {
      const waybill = args.waybill?.trim()
      const phone = args.phoneSuffix
      if ((waybill !== undefined && !waybillPattern.test(waybill)) || (phone !== undefined && !/^\d{4}$/.test(phone))) {
        throw new ToolArgsError(['Use an exact tracking number and, when required, four phone digits.'])
      }
      if ((waybill !== undefined && (args.startDate !== undefined || args.endDate !== undefined || args.after !== undefined)) ||
        (args.after !== undefined && (args.startDate === undefined || args.endDate === undefined))) {
        throw new ToolArgsError(['Use a date range with a page cursor, or use an exact tracking number on its own.'])
      }
      const range = resolveRange(args.startDate, args.endDate)
      let cursor: OrderCursor | undefined
      if (args.after !== undefined) {
        try {
          if (args.after.length > 120) throw new Error('Page cursor is too long')
          cursor = cursorSchema.parse(JSON.parse(args.after))
        } catch (error) {
          throw new ToolArgsError(['Copy the page cursor returned by the previous order query.'])
        }
      }
      const sessionId = exec.agent?.id
      const stillAuthorized = () => sessionId !== undefined && authorized(sessionId)
      const task = (async () => {
        const output = (value: object) => ({ result: JSON.stringify(value) })
        const signal = AbortSignal.any([exec.signal, lifecycle.signal, AbortSignal.timeout(database.timeoutMs + server.timeoutMs)])
        signal.throwIfAborted()
        if (!stillAuthorized()) return output({ kind: 'store_forbidden' })
        const lookupTrace = async (number: string, carrier: { code: string | undefined; name: string | undefined }) => {
          if (!carrier.code && !carrier.name) return { kind: 'tracking_unavailable' } as const
          try {
            return await readTrace(ctx, server, number, phone, carrier, stillAuthorized, signal)
          } catch (error) {
            signal.throwIfAborted()
            return { kind: 'tracking_unavailable' } as const
          }
        }
        const data = await withOrderDatabase(ctx, database, signal, async connection => {
          if (waybill !== undefined) {
            const owners = await findOwners(connection, database.timeoutMs, [waybill])
            return verifyOwnership(owners.get(waybill) ?? [], waybill, stores)
          }
          if (!canList) return { kind: 'database_unavailable' } as const
          const page = await listOrders(connection, database.timeoutMs, stores, range, canReadAmount, cursor)
          if (page.kind !== 'orders') return page
          const numbers = page.orders.flatMap(({ waybill: number }) => number && waybillPattern.test(number) ? [number] : [])
          const owners = args.includeTracking === false ? undefined : await findOwners(connection, database.timeoutMs, numbers)
          return { ...page, owners }
        })
        signal.throwIfAborted()
        if (!stillAuthorized()) return output({ kind: 'store_forbidden' })
        if (data.kind === 'orders') {
          const traces = new Map<string, ReturnType<typeof lookupTrace>>()
          const orders = await Promise.all(data.orders.map(async ({ identity, ...order }) => {
            if (!data.owners) return order
            if (!order.waybill) return { ...order, tracking: { kind: 'no_waybill' } }
            const owner = verifyOwnership(data.owners.get(order.waybill) ?? [], order.waybill, stores, identity)
            if (owner.kind !== 'verified') return { ...order, tracking: { kind: 'tracking_unavailable' } }
            let pending = traces.get(order.waybill)
            if (!pending) {
              pending = lookupTrace(order.waybill, owner.carrier)
              traces.set(order.waybill, pending)
            }
            const trace = await pending
            if (trace.kind !== 'completed') return { ...order, tracking: { kind: 'tracking_unavailable' } }
            return { ...order, tracking: { kind: 'completed', carrier: trace.kuaidiName, state: trace.state, data: trace.data, nodeCount: trace.data.length } }
          }))
          signal.throwIfAborted()
          return output(stillAuthorized()
            ? { kind: 'orders', range, storeIds: [...stores], orders, next: data.next }
            : { kind: 'store_forbidden' })
        }
        if (data.kind !== 'verified' || waybill === undefined) return output(data)
        if (args.includeTracking === false) return output({ kind: 'waybill_verified', waybill })
        const result = await lookupTrace(waybill, data.carrier)
        signal.throwIfAborted()
        return output(stillAuthorized() ? result : { kind: 'store_forbidden' })
      })()
      tasks.add(task)
      void task.then(() => tasks.delete(task), () => tasks.delete(task))
      return task
    },
  })
  ctx.effect(() => {
    const dispose = ctx.tools.register(tool)
    return async () => {
      dispose()
      lifecycle.abort()
      await Promise.allSettled(tasks)
    }
  }, 'xlx-team: verified tracking')
  return tool
}
