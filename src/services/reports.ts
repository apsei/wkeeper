import { one, query, toDbTimestamp } from '../db'
import { startOfDay, endOfDay, moscowMonthBounds } from '../dateUtils'
import { badRequest, notFound } from '../errors'

export interface InventoryStatus {
  id: number
  name: string
  currentStock: number
  unit: string
  monthlyInflow: number
  monthlyOutflow: number
  turnoverRate: number
  lastMovement: Date | null
}

export interface TransactionSummary {
  total: number
  incoming: number
  outgoing: number
  daily: Array<{ date: string; in: number; out: number; total: number }>
}

export interface WorkerPerformance {
  workerId: number
  workerName: string
  transactionCount: number
  totalQuantity: number
}

export interface ConsumptionForecast {
  productId: number
  productName: string
  currentStock: number
  avgDailyConsumption: number
  daysToStockout: number | null
}

export interface DestinationStats {
  destinationId: number
  destinationName: string
  transactionCount: number
  totalQuantity: number
}

export interface SupplierStats {
  supplierId: number
  supplierName: string
  transactionCount: number
  totalQuantity: number
}

/** How far ahead the consumption forecast looks (the UI is titled "на 30 дней"). */
export const FORECAST_HORIZON_DAYS = 30

/** Date filter on alias.date for the given inclusive range (Moscow calendar days). */
function buildDateWhere(from?: Date, to?: Date, alias = 't'): { clause: string; params: unknown[] } {
  const parts: string[] = []
  const params: unknown[] = []
  if (from) {
    params.push(toDbTimestamp(startOfDay(from)))
    parts.push(`${alias}.date >= $${params.length}::timestamp`)
  }
  if (to) {
    params.push(toDbTimestamp(endOfDay(to)))
    parts.push(`${alias}.date <= $${params.length}::timestamp`)
  }
  return { clause: parts.length ? parts.join(' AND ') : '', params }
}

export async function getInventoryStatus(): Promise<InventoryStatus[]> {
  const { start, end } = moscowMonthBounds()
  const monthStart = toDbTimestamp(start)
  const monthEnd = toDbTimestamp(end)

  const rows = await query<{
    id: number
    name: string
    quantity: number
    unit: string
    monthlyInflow: string
    monthlyOutflow: string
    lastMovement: Date | null
  }>(
    `SELECT p.id, p.name, p.quantity, p.unit,
            COALESCE(mi.total, 0)::bigint AS "monthlyInflow",
            COALESCE(mo.total, 0)::bigint AS "monthlyOutflow",
            lm."lastMovement"
       FROM product p
       LEFT JOIN (
         SELECT ti."productId", SUM(ti.delta) AS total
           FROM "TransactionItem" ti
           JOIN "transaction" t ON t.id = ti."transactionId"
          WHERE t.type = 'in' AND t.date >= $1::timestamp AND t.date <= $2::timestamp
          GROUP BY ti."productId"
       ) mi ON mi."productId" = p.id
       LEFT JOIN (
         SELECT ti."productId", SUM(ABS(ti.delta)) AS total
           FROM "TransactionItem" ti
           JOIN "transaction" t ON t.id = ti."transactionId"
          WHERE t.type = 'out' AND t.date >= $1::timestamp AND t.date <= $2::timestamp
          GROUP BY ti."productId"
       ) mo ON mo."productId" = p.id
       LEFT JOIN (
         SELECT ti."productId", MAX(t.date) AS "lastMovement"
           FROM "TransactionItem" ti
           JOIN "transaction" t ON t.id = ti."transactionId"
          GROUP BY ti."productId"
       ) lm ON lm."productId" = p.id
      ORDER BY p.name ASC`,
    [monthStart, monthEnd],
  )

  return rows.map((p) => {
    const inFlow = Number(p.monthlyInflow)
    const outFlow = Number(p.monthlyOutflow)
    return {
      id: p.id,
      name: p.name,
      currentStock: p.quantity,
      unit: p.unit,
      monthlyInflow: inFlow,
      monthlyOutflow: outFlow,
      turnoverRate: p.quantity > 0 ? outFlow / (p.quantity + outFlow) : outFlow > 0 ? 1 : 0,
      lastMovement: p.lastMovement,
    }
  })
}

export async function getTransactionSummary(from?: Date, to?: Date): Promise<TransactionSummary> {
  const { clause, params } = buildDateWhere(from, to, 't')
  const dateSql = clause ? `AND ${clause}` : ''

  // Item-level counts (the frontend KPI cards count ledger lines, as before).
  const totals = await one<{ total: number; incoming: number; outgoing: number }>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE t.type = 'in')::int AS incoming,
            count(*) FILTER (WHERE t.type = 'out')::int AS outgoing
       FROM "TransactionItem" ti
       JOIN "transaction" t ON t.id = ti."transactionId"
      WHERE true ${dateSql}`,
    params,
  )

  // Group by Moscow calendar day (UTC+3, no DST).
  const dailyRows = await query<{ day: string; type: string; count: number }>(
    `SELECT ((t.date + interval '3 hours')::date)::text AS day, t.type, count(*)::int AS count
       FROM "TransactionItem" ti
       JOIN "transaction" t ON t.id = ti."transactionId"
      WHERE true ${dateSql}
      GROUP BY 1, 2
      ORDER BY 1 ASC`,
    params,
  )

  const byDay = new Map<string, { in: number; out: number; total: number; iso: string }>()
  for (const row of dailyRows) {
    const entry = byDay.get(row.day) ?? {
      in: 0,
      out: 0,
      total: 0,
      iso: new Date(`${row.day}T00:00:00+03:00`).toISOString(),
    }
    if (row.type === 'in') entry.in += row.count
    if (row.type === 'out') entry.out += row.count
    entry.total += row.count
    byDay.set(row.day, entry)
  }
  const daily = Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, v]) => ({ date: v.iso, in: v.in, out: v.out, total: v.total }))

  return {
    total: totals?.total ?? 0,
    incoming: totals?.incoming ?? 0,
    outgoing: totals?.outgoing ?? 0,
    daily,
  }
}

export async function getTopProducts(from?: Date, to?: Date, limit: number = 20) {
  const { clause, params } = buildDateWhere(from, to, 't')
  params.push(limit)
  const limitParam = `$${params.length}`

  // Outgoing deltas are negative, so rank by absolute consumption (largest first).
  const rows = await query<{ id: number; name: string; total: string }>(
    `SELECT ti."productId" AS id, ti."productName" AS name, SUM(ABS(ti.delta))::bigint AS total
       FROM "TransactionItem" ti
       JOIN "transaction" t ON t.id = ti."transactionId"
      WHERE t.type = 'out' ${clause ? `AND ${clause}` : ''}
      GROUP BY ti."productId", ti."productName"
      ORDER BY total DESC, name ASC
      LIMIT ${limitParam}`,
    params,
  )

  return rows.map((r) => ({ id: r.id, name: r.name, total: Number(r.total) }))
}

export async function getLowStock(threshold: number = 10) {
  return query(
    'SELECT * FROM product WHERE quantity <= $1 ORDER BY quantity ASC, id ASC',
    [threshold],
  )
}

export async function getWorkerPerformance(from?: Date, to?: Date): Promise<WorkerPerformance[]> {
  const { clause, params } = buildDateWhere(from, to, 't')
  const rows = await query<{
    workerId: number
    workerName: string | null
    transactionCount: number
    totalQuantity: string
  }>(
    `SELECT t."workerId", w."fullName" AS "workerName",
            count(ti.id)::int AS "transactionCount",
            COALESCE(SUM(ABS(ti.delta)), 0)::bigint AS "totalQuantity"
       FROM "transaction" t
       JOIN "TransactionItem" ti ON ti."transactionId" = t.id
       LEFT JOIN worker w ON w.id = t."workerId"
      WHERE t.type = 'out' AND t."workerId" IS NOT NULL ${clause ? `AND ${clause}` : ''}
      GROUP BY t."workerId", w."fullName"`,
    params,
  )

  const results: WorkerPerformance[] = rows.map((r) => ({
    workerId: r.workerId,
    workerName: r.workerName || `удаленный #${r.workerId}`,
    transactionCount: r.transactionCount,
    totalQuantity: Number(r.totalQuantity),
  }))

  const workers = await query<{ id: number; fullName: string }>(
    'SELECT id, "fullName" FROM worker WHERE deleted = false',
  )
  for (const w of workers) {
    if (!results.some((r) => r.workerId === w.id)) {
      results.push({ workerId: w.id, workerName: w.fullName, transactionCount: 0, totalQuantity: 0 })
    }
  }

  return results.sort((a, b) => b.totalQuantity - a.totalQuantity)
}

export async function getConsumptionForecast(periodDays: number = 30): Promise<ConsumptionForecast[]> {
  if (!Number.isInteger(periodDays) || periodDays < 1) {
    throw badRequest('days must be a positive integer')
  }

  // Zero-stock products are included: if they still have consumption they show 0 days left.
  const products = await query<{ id: number; name: string; quantity: number }>(
    'SELECT id, name, quantity FROM product ORDER BY name ASC, id ASC',
  )
  if (products.length === 0) return []

  const periodStart = toDbTimestamp(new Date(Date.now() - periodDays * 86_400_000))
  const consumption = await query<{ productId: number; total: string }>(
    `SELECT ti."productId", SUM(ABS(ti.delta))::bigint AS total
       FROM "TransactionItem" ti
       JOIN "transaction" t ON t.id = ti."transactionId"
      WHERE t.type = 'out' AND t.date >= $1::timestamp
      GROUP BY ti."productId"`,
    [periodStart],
  )
  const consumptionMap = new Map(consumption.map((c) => [c.productId, Number(c.total)]))

  return products
    .map((p) => {
      const totalConsumed = consumptionMap.get(p.id) ?? 0
      const avgDailyConsumption = totalConsumed / periodDays
      return {
        productId: p.id,
        productName: p.name,
        currentStock: p.quantity,
        avgDailyConsumption,
        daysToStockout: avgDailyConsumption > 0 ? p.quantity / avgDailyConsumption : null,
      }
    })
    .filter((f) => f.daysToStockout !== null && f.daysToStockout <= FORECAST_HORIZON_DAYS)
    .sort((a, b) => a.daysToStockout! - b.daysToStockout!)
}

export async function getDestinationStats(from?: Date, to?: Date): Promise<DestinationStats[]> {
  const { clause, params } = buildDateWhere(from, to, 't')
  const rows = await query<{
    destinationId: number
    destinationName: string | null
    transactionCount: number
    totalQuantity: string
  }>(
    `SELECT t."destinationId", l.name AS "destinationName",
            count(ti.id)::int AS "transactionCount",
            COALESCE(SUM(ABS(ti.delta)), 0)::bigint AS "totalQuantity"
       FROM "transaction" t
       JOIN "TransactionItem" ti ON ti."transactionId" = t.id
       LEFT JOIN location l ON l.id = t."destinationId"
      WHERE t.type = 'out' AND t."destinationId" IS NOT NULL ${clause ? `AND ${clause}` : ''}
      GROUP BY t."destinationId", l.name`,
    params,
  )

  return rows
    .map((r) => ({
      destinationId: r.destinationId,
      destinationName: r.destinationName || `удаленный #${r.destinationId}`,
      transactionCount: r.transactionCount,
      totalQuantity: Number(r.totalQuantity),
    }))
    .sort((a, b) => b.totalQuantity - a.totalQuantity)
}

export async function getSupplierStats(from?: Date, to?: Date): Promise<SupplierStats[]> {
  const { clause, params } = buildDateWhere(from, to, 't')
  const rows = await query<{
    supplierId: number
    supplierName: string | null
    transactionCount: number
    totalQuantity: string
  }>(
    `SELECT t."supplierId", s.name AS "supplierName",
            count(ti.id)::int AS "transactionCount",
            COALESCE(SUM(ti.delta), 0)::bigint AS "totalQuantity"
       FROM "transaction" t
       JOIN "TransactionItem" ti ON ti."transactionId" = t.id
       LEFT JOIN supplier s ON s.id = t."supplierId"
      WHERE t.type = 'in' AND t."supplierId" IS NOT NULL ${clause ? `AND ${clause}` : ''}
      GROUP BY t."supplierId", s.name`,
    params,
  )

  return rows
    .map((r) => ({
      supplierId: r.supplierId,
      supplierName: r.supplierName || `удаленный #${r.supplierId}`,
      transactionCount: r.transactionCount,
      totalQuantity: Number(r.totalQuantity),
    }))
    .sort((a, b) => b.totalQuantity - a.totalQuantity)
}

// ---------------------------------------------------------------------------
// Per-entity report (one product / worker / supplier / destination)
// ---------------------------------------------------------------------------

export type EntityType = 'product' | 'worker' | 'supplier' | 'destination'

export const ENTITY_TYPES: readonly EntityType[] = ['product', 'worker', 'supplier', 'destination']

export function isEntityType(value: string): value is EntityType {
  return (ENTITY_TYPES as readonly string[]).includes(value)
}

export interface EntityDetail {
  label: string
  value: string
}

export interface EntityBreakdownRow {
  id: number | null
  name: string
  unit: string | null
  transactions: number
  quantity: number
  lastDate: Date | null
}

export interface EntityBreakdown {
  key: string
  title: string
  rows: EntityBreakdownRow[]
}

export interface EntityReportTransaction {
  id: number
  date: Date
  type: string
  quantity: number
  supplierName: string | null
  destinationName: string | null
  workerName: string | null
  authorUsername: string | null
  note: string | null
  items: Array<{ productId: number | null; productName: string; delta: number }>
}

export interface EntityReport {
  entityType: EntityType
  entityId: number
  entity: {
    id: number
    name: string
    deleted: boolean
    createdAt: Date | null
    details: EntityDetail[]
  }
  period: { from: Date | null; to: Date | null }
  summary: {
    transactions: number
    incomingTransactions: number
    outgoingTransactions: number
    incomingQuantity: number
    outgoingQuantity: number
    totalQuantity: number
    lastTransaction: Date | null
    currentStock: number | null
    unit: string | null
  }
  daily: Array<{ date: string; incoming: number; outgoing: number }>
  breakdowns: EntityBreakdown[]
  recentTransactions: EntityReportTransaction[]
}

const ENTITY_DATE_FORMAT = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
})

function formatEntityDate(value: Date | null | undefined): string {
  if (!value) return '—'
  return ENTITY_DATE_FORMAT.format(new Date(value))
}

function entityTransactionCondition(entityType: EntityType, entityId: number, txAlias: string): string {
  // entityId is always a validated positive integer.
  switch (entityType) {
    case 'product':
      return `EXISTS (SELECT 1 FROM "TransactionItem" xi WHERE xi."transactionId" = ${txAlias}.id AND xi."productId" = ${entityId})`
    case 'supplier':
      return `${txAlias}."supplierId" = ${entityId}`
    case 'destination':
      return `${txAlias}."destinationId" = ${entityId}`
    case 'worker':
      return `${txAlias}."workerId" = ${entityId}`
  }
}

interface LoadedEntity {
  id: number
  name: string
  deleted: boolean
  createdAt: Date | null
  details: EntityDetail[]
  currentStock: number | null
  unit: string | null
}

async function loadEntity(entityType: EntityType, entityId: number): Promise<LoadedEntity | null> {
  if (entityType === 'product') {
    const row = await one<{
      id: number
      name: string
      sku: string | null
      unit: string
      quantity: number
      createdAt: Date
    }>('SELECT id, name, sku, unit, quantity, "createdAt" FROM product WHERE id = $1', [entityId])
    if (!row) return null
    return {
      id: row.id,
      name: row.name,
      deleted: false,
      createdAt: row.createdAt,
      currentStock: row.quantity,
      unit: row.unit,
      details: [
        { label: 'Артикул', value: row.sku || '—' },
        { label: 'Единица измерения', value: row.unit },
        { label: 'Остаток на складе', value: `${row.quantity} ${row.unit}` },
        { label: 'Создан', value: formatEntityDate(row.createdAt) },
      ],
    }
  }

  if (entityType === 'worker') {
    const row = await one<{
      id: number
      fullName: string
      phone: string | null
      position: string | null
      deleted: boolean
      createdAt: Date
    }>('SELECT id, "fullName", phone, position, deleted, "createdAt" FROM worker WHERE id = $1', [entityId])
    if (!row) return null
    return {
      id: row.id,
      name: row.fullName,
      deleted: row.deleted,
      createdAt: row.createdAt,
      currentStock: null,
      unit: null,
      details: [
        { label: 'Должность', value: row.position || '—' },
        { label: 'Телефон', value: row.phone || '—' },
        { label: 'Создан', value: formatEntityDate(row.createdAt) },
      ],
    }
  }

  if (entityType === 'supplier') {
    const row = await one<{
      id: number
      name: string
      phone: string | null
      email: string | null
      deleted: boolean
      createdAt: Date
    }>('SELECT id, name, phone, email, deleted, "createdAt" FROM supplier WHERE id = $1', [entityId])
    if (!row) return null
    return {
      id: row.id,
      name: row.name,
      deleted: row.deleted,
      createdAt: row.createdAt,
      currentStock: null,
      unit: null,
      details: [
        { label: 'Телефон', value: row.phone || '—' },
        { label: 'Email', value: row.email || '—' },
        { label: 'Создан', value: formatEntityDate(row.createdAt) },
      ],
    }
  }

  const row = await one<{
    id: number
    name: string
    city: string | null
    district: string | null
    address: string | null
    deleted: boolean
    createdAt: Date
  }>('SELECT id, name, city, district, address, deleted, "createdAt" FROM location WHERE id = $1', [entityId])
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    deleted: row.deleted,
    createdAt: row.createdAt,
    currentStock: null,
    unit: null,
    details: [
      { label: 'Город', value: row.city || '—' },
      { label: 'Район', value: row.district || '—' },
      { label: 'Адрес', value: row.address || '—' },
      { label: 'Создан', value: formatEntityDate(row.createdAt) },
    ],
  }
}

interface RawBreakdownRow {
  id: number | null
  name: string
  unit: string | null
  transactions: number
  quantity: string
  lastDate: Date | null
}

function mapBreakdownRows(rows: RawBreakdownRow[]): EntityBreakdownRow[] {
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    unit: r.unit,
    transactions: r.transactions,
    quantity: Number(r.quantity),
    lastDate: r.lastDate,
  }))
}

async function fetchEntityTransactions(
  entityType: EntityType,
  entityId: number,
  from: Date | undefined,
  to: Date | undefined,
  limit: number,
): Promise<EntityReportTransaction[]> {
  const { clause, params } = buildDateWhere(from, to, 't')
  const dateSql = clause ? `AND ${clause}` : ''
  const whereEntity = entityTransactionCondition(entityType, entityId, 't')
  const itemFilter = entityType === 'product' ? `AND ti."productId" = ${entityId}` : ''
  params.push(limit)

  const rows = await query<{
    id: number
    date: Date
    type: string
    note: string | null
    supplier_name: string | null
    destination_name: string | null
    worker_name: string | null
    author_username: string | null
    quantity: number
    items: Array<{ productId: number | null; productName: string; delta: number }>
  }>(
    `SELECT t.id, t.date, t.type, t.note,
            COALESCE(s.name, t."supplierName") AS supplier_name,
            COALESCE(d.name, t."destinationName") AS destination_name,
            w."fullName" AS worker_name,
            a.username AS author_username,
            COALESCE(agg.quantity, 0)::int AS quantity,
            COALESCE(agg.items, '[]'::json) AS items
       FROM "transaction" t
       LEFT JOIN supplier s ON s.id = t."supplierId"
       LEFT JOIN location d ON d.id = t."destinationId"
       LEFT JOIN worker w ON w.id = t."workerId"
       LEFT JOIN "User" a ON a.id = t."authorId"
       LEFT JOIN LATERAL (
         SELECT COALESCE(SUM(ABS(ti.delta)), 0)::int AS quantity,
                json_agg(json_build_object(
                  'productId', ti."productId",
                  'productName', ti."productName",
                  'delta', ti.delta
                ) ORDER BY ti.id) AS items
           FROM "TransactionItem" ti
          WHERE ti."transactionId" = t.id ${itemFilter}
       ) agg ON true
      WHERE ${whereEntity} ${dateSql}
      ORDER BY t.date DESC, t.id DESC
      LIMIT $${params.length}`,
    params,
  )

  return rows.map((r) => ({
    id: r.id,
    date: r.date,
    type: r.type,
    quantity: r.quantity,
    supplierName: r.supplier_name,
    destinationName: r.destination_name,
    workerName: r.worker_name,
    authorUsername: r.author_username,
    note: r.note,
    items: r.items ?? [],
  }))
}

/**
 * Full report for a single entity: profile card, period totals, daily movement,
 * related breakdowns and the latest transactions (including soft-deleted entities
 * whose history is still referenced by transactions).
 */
export async function getEntityReport(
  entityType: EntityType,
  entityId: number,
  from?: Date,
  to?: Date,
  transactionLimit = 50,
): Promise<EntityReport> {
  if (!Number.isInteger(entityId) || entityId < 1) throw badRequest('invalid entityId')

  const entity = await loadEntity(entityType, entityId)
  if (!entity) throw notFound('entity not found')

  const { clause, params } = buildDateWhere(from, to, 't')
  const dateSql = clause ? `AND ${clause}` : ''
  const txCond = entityTransactionCondition(entityType, entityId, 't')
  const baseWhere = `${txCond} ${dateSql}`
  const joinItems =
    entityType === 'product'
      ? `JOIN "TransactionItem" ti ON ti."transactionId" = t.id AND ti."productId" = ${entityId}`
      : `JOIN "TransactionItem" ti ON ti."transactionId" = t.id`

  const summaryRow = await one<{
    transactions: number
    incomingTransactions: number
    outgoingTransactions: number
    incomingQuantity: string
    outgoingQuantity: string
    lastTransaction: Date | null
  }>(
    `SELECT count(DISTINCT t.id)::int AS transactions,
            count(DISTINCT t.id) FILTER (WHERE t.type = 'in')::int AS "incomingTransactions",
            count(DISTINCT t.id) FILTER (WHERE t.type = 'out')::int AS "outgoingTransactions",
            COALESCE(SUM(ABS(ti.delta)) FILTER (WHERE t.type = 'in'), 0)::bigint AS "incomingQuantity",
            COALESCE(SUM(ABS(ti.delta)) FILTER (WHERE t.type = 'out'), 0)::bigint AS "outgoingQuantity",
            MAX(t.date) AS "lastTransaction"
       FROM "transaction" t
       ${joinItems}
      WHERE ${baseWhere}`,
    params,
  )

  const dailyRows = await query<{ day: string; incoming: string; outgoing: string }>(
    `SELECT ((t.date + interval '3 hours')::date)::text AS day,
            COALESCE(SUM(ABS(ti.delta)) FILTER (WHERE t.type = 'in'), 0)::bigint AS incoming,
            COALESCE(SUM(ABS(ti.delta)) FILTER (WHERE t.type = 'out'), 0)::bigint AS outgoing
       FROM "transaction" t
       ${joinItems}
      WHERE ${baseWhere}
      GROUP BY 1
      ORDER BY 1 ASC`,
    params,
  )

  const breakdowns: EntityBreakdown[] = []

  if (entityType === 'product') {
    const suppliers = await query<RawBreakdownRow>(
      `SELECT t."supplierId" AS id,
              COALESCE(s.name, t."supplierName", 'Поставщик не указан') AS name,
              NULL::text AS unit,
              count(DISTINCT t.id)::int AS transactions,
              SUM(ABS(ti.delta))::bigint AS quantity,
              MAX(t.date) AS "lastDate"
         FROM "transaction" t
         JOIN "TransactionItem" ti ON ti."transactionId" = t.id AND ti."productId" = ${entityId}
         LEFT JOIN supplier s ON s.id = t."supplierId"
        WHERE t.type = 'in' ${dateSql}
        GROUP BY 1, 2
        ORDER BY quantity DESC, name ASC`,
      params,
    )
    const destinations = await query<RawBreakdownRow>(
      `SELECT t."destinationId" AS id,
              COALESCE(l.name, t."destinationName", 'Объект не указан') AS name,
              NULL::text AS unit,
              count(DISTINCT t.id)::int AS transactions,
              SUM(ABS(ti.delta))::bigint AS quantity,
              MAX(t.date) AS "lastDate"
         FROM "transaction" t
         JOIN "TransactionItem" ti ON ti."transactionId" = t.id AND ti."productId" = ${entityId}
         LEFT JOIN location l ON l.id = t."destinationId"
        WHERE t.type = 'out' ${dateSql}
        GROUP BY 1, 2
        ORDER BY quantity DESC, name ASC`,
      params,
    )
    breakdowns.push(
      { key: 'suppliers', title: 'Поставщики', rows: mapBreakdownRows(suppliers) },
      { key: 'destinations', title: 'Объекты', rows: mapBreakdownRows(destinations) },
    )
  } else if (entityType === 'worker') {
    const products = await query<RawBreakdownRow>(
      `SELECT ti."productId" AS id,
              COALESCE(p.name, ti."productName") AS name,
              p.unit AS unit,
              count(DISTINCT t.id)::int AS transactions,
              SUM(ABS(ti.delta))::bigint AS quantity,
              MAX(t.date) AS "lastDate"
         FROM "transaction" t
         JOIN "TransactionItem" ti ON ti."transactionId" = t.id
         LEFT JOIN product p ON p.id = ti."productId"
        WHERE t."workerId" = ${entityId} ${dateSql}
        GROUP BY 1, 2, 3
        ORDER BY quantity DESC, name ASC`,
      params,
    )
    const destinations = await query<RawBreakdownRow>(
      `SELECT t."destinationId" AS id,
              COALESCE(l.name, t."destinationName", 'Объект не указан') AS name,
              NULL::text AS unit,
              count(DISTINCT t.id)::int AS transactions,
              SUM(ABS(ti.delta))::bigint AS quantity,
              MAX(t.date) AS "lastDate"
         FROM "transaction" t
         JOIN "TransactionItem" ti ON ti."transactionId" = t.id
         LEFT JOIN location l ON l.id = t."destinationId"
        WHERE t."workerId" = ${entityId} ${dateSql}
        GROUP BY 1, 2
        ORDER BY quantity DESC, name ASC`,
      params,
    )
    breakdowns.push(
      { key: 'products', title: 'Товары', rows: mapBreakdownRows(products) },
      { key: 'destinations', title: 'Объекты', rows: mapBreakdownRows(destinations) },
    )
  } else if (entityType === 'supplier') {
    const products = await query<RawBreakdownRow>(
      `SELECT ti."productId" AS id,
              COALESCE(p.name, ti."productName") AS name,
              p.unit AS unit,
              count(DISTINCT t.id)::int AS transactions,
              SUM(ABS(ti.delta))::bigint AS quantity,
              MAX(t.date) AS "lastDate"
         FROM "transaction" t
         JOIN "TransactionItem" ti ON ti."transactionId" = t.id
         LEFT JOIN product p ON p.id = ti."productId"
        WHERE t."supplierId" = ${entityId} AND t.type = 'in' ${dateSql}
        GROUP BY 1, 2, 3
        ORDER BY quantity DESC, name ASC`,
      params,
    )
    breakdowns.push({ key: 'products', title: 'Поставляемые товары', rows: mapBreakdownRows(products) })
  } else {
    const products = await query<RawBreakdownRow>(
      `SELECT ti."productId" AS id,
              COALESCE(p.name, ti."productName") AS name,
              p.unit AS unit,
              count(DISTINCT t.id)::int AS transactions,
              SUM(ABS(ti.delta))::bigint AS quantity,
              MAX(t.date) AS "lastDate"
         FROM "transaction" t
         JOIN "TransactionItem" ti ON ti."transactionId" = t.id
         LEFT JOIN product p ON p.id = ti."productId"
        WHERE t."destinationId" = ${entityId} ${dateSql}
        GROUP BY 1, 2, 3
        ORDER BY quantity DESC, name ASC`,
      params,
    )
    const workers = await query<RawBreakdownRow>(
      `SELECT t."workerId" AS id,
              COALESCE(w."fullName", 'Не указан') AS name,
              NULL::text AS unit,
              count(DISTINCT t.id)::int AS transactions,
              SUM(ABS(ti.delta))::bigint AS quantity,
              MAX(t.date) AS "lastDate"
         FROM "transaction" t
         JOIN "TransactionItem" ti ON ti."transactionId" = t.id
         LEFT JOIN worker w ON w.id = t."workerId"
        WHERE t."destinationId" = ${entityId} ${dateSql}
        GROUP BY 1, 2
        ORDER BY quantity DESC, name ASC`,
      params,
    )
    breakdowns.push(
      { key: 'products', title: 'Товары', rows: mapBreakdownRows(products) },
      { key: 'workers', title: 'Сотрудники', rows: mapBreakdownRows(workers) },
    )
  }

  const incomingQuantity = Number(summaryRow?.incomingQuantity ?? 0)
  const outgoingQuantity = Number(summaryRow?.outgoingQuantity ?? 0)

  return {
    entityType,
    entityId,
    entity: {
      id: entity.id,
      name: entity.name,
      deleted: entity.deleted,
      createdAt: entity.createdAt,
      details: entity.details,
    },
    period: { from: from ?? null, to: to ?? null },
    summary: {
      transactions: summaryRow?.transactions ?? 0,
      incomingTransactions: summaryRow?.incomingTransactions ?? 0,
      outgoingTransactions: summaryRow?.outgoingTransactions ?? 0,
      incomingQuantity,
      outgoingQuantity,
      totalQuantity: incomingQuantity + outgoingQuantity,
      lastTransaction: summaryRow?.lastTransaction ?? null,
      currentStock: entity.currentStock,
      unit: entity.unit,
    },
    daily: dailyRows.map((r) => ({
      date: new Date(`${r.day}T00:00:00+03:00`).toISOString(),
      incoming: Number(r.incoming),
      outgoing: Number(r.outgoing),
    })),
    breakdowns,
    recentTransactions: await fetchEntityTransactions(entityType, entityId, from, to, transactionLimit),
  }
}

export async function getEntityTitle(
  entityType: EntityType,
  entityId: number,
): Promise<{ name: string; deleted: boolean }> {
  if (!Number.isInteger(entityId) || entityId < 1) throw badRequest('invalid entityId')
  const entity = await loadEntity(entityType, entityId)
  if (!entity) throw notFound('entity not found')
  return { name: entity.name, deleted: entity.deleted }
}

export async function getEntityTransactions(
  entityType: EntityType,
  entityId: number,
  from?: Date,
  to?: Date,
  limit = 5000,
): Promise<EntityReportTransaction[]> {
  if (!Number.isInteger(entityId) || entityId < 1) throw badRequest('invalid entityId')
  const entity = await loadEntity(entityType, entityId)
  if (!entity) throw notFound('entity not found')
  return fetchEntityTransactions(entityType, entityId, from, to, limit)
}
