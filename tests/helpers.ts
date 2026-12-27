import request from 'supertest'
import { app } from '../src/app'
import { query } from '../src/db'
import { generateToken } from '../src/auth'

export { query }

let counter = 0
const next = () => ++counter

export const api = () => request(app)

// Full wipe in FK-safe order. Refuses to run unless the active database name
// ends with `_test` (defense-in-depth on top of tests/guard.ts).
export async function resetDb() {
  const rows = await query<{ db: string }>('SELECT current_database() AS db')
  const db = rows[0]?.db ?? ''
  if (!db.endsWith('_test')) {
    throw new Error(`resetDb: refusing to touch database "${db}" (name must end with "_test")`)
  }
  await query(
    `TRUNCATE TABLE "TransactionEdit", "TransactionItem", "transaction", "ToolAssignment", tool, worker, supplier, location, product, "User" RESTART IDENTITY CASCADE`,
  )
}

export type RoleUser = { id: number; username: string; role: string }
export type Roles = {
  admin: RoleUser
  worker: RoleUser
  adminToken: string
  workerToken: string
}

export async function seedRoles(): Promise<Roles> {
  const adminRows = await query<RoleUser>(
    `INSERT INTO "User" (username, "passwordHash", role) VALUES ('admin', 'x', 'admin') RETURNING id, username, role`,
  )
  const workerRows = await query<RoleUser>(
    `INSERT INTO "User" (username, "passwordHash", role) VALUES ('worker1', 'x', 'worker') RETURNING id, username, role`,
  )
  const admin = adminRows[0]
  const worker = workerRows[0]
  return {
    admin,
    worker,
    adminToken: generateToken(admin.id, admin.username, admin.role),
    workerToken: generateToken(worker.id, worker.username, worker.role),
  }
}

export async function createProduct(overrides: { name?: string; unit?: string; quantity?: number } = {}) {
  const name = overrides.name ?? `product-${next()}`
  const rows = await query(
    `INSERT INTO product (name, "nameNormalized", unit, quantity)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [name, name.toLowerCase(), overrides.unit ?? 'шт', overrides.quantity ?? 0],
  )
  return rows[0]
}

export async function createWorkerEntity(overrides: { fullName?: string } = {}) {
  const rows = await query(
    'INSERT INTO worker ("fullName") VALUES ($1) RETURNING *',
    [overrides.fullName ?? `worker-${next()}`],
  )
  return rows[0]
}

export async function createSupplier(name?: string) {
  const rows = await query('INSERT INTO supplier (name) VALUES ($1) RETURNING *', [name ?? `supplier-${next()}`])
  return rows[0]
}

export async function createLocation(name?: string) {
  const rows = await query('INSERT INTO location (name) VALUES ($1) RETURNING *', [name ?? `loc-${next()}`])
  return rows[0]
}

export async function createTool(overrides: { name?: string; totalQuantity?: number; availableQuantity?: number } = {}) {
  const total = overrides.totalQuantity ?? 1
  const rows = await query(
    `INSERT INTO tool (name, "totalQuantity", "availableQuantity")
     VALUES ($1, $2, $3)
     RETURNING *`,
    [overrides.name ?? `tool-${next()}`, total, overrides.availableQuantity ?? total],
  )
  return rows[0]
}

/** Creates a transaction with one item directly (for report/transaction route fixtures). */
export async function createTransaction(
  type: 'in' | 'out',
  items: Array<{ productId: number; productName: string; delta: number }>,
  extra: { supplierId?: number; supplierName?: string; destinationId?: number; destinationName?: string; workerId?: number; date?: Date; note?: string } = {},
) {
  const rows = await query(
    `INSERT INTO "transaction" (type, date, "supplierId", "supplierName", "destinationId", "destinationName", "workerId", note)
     VALUES ($1, COALESCE($2::timestamp, (now() AT TIME ZONE 'UTC')), $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [
      type,
      extra.date ? extra.date.toISOString().replace('T', ' ').replace('Z', '') : null,
      extra.supplierId ?? null,
      extra.supplierName ?? null,
      extra.destinationId ?? null,
      extra.destinationName ?? null,
      extra.workerId ?? null,
      extra.note ?? null,
    ],
  )
  const tx = rows[0]
  for (const item of items) {
    await query(
      `INSERT INTO "TransactionItem" ("transactionId", "productId", "productName", delta)
       VALUES ($1, $2, $3, $4)`,
      [tx.id, item.productId, item.productName, item.delta],
    )
  }
  return tx
}
