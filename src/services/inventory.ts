import type { PoolClient } from 'pg'
import { NOW_UTC, toDbTimestamp } from '../db'
import { badRequest, notFound } from '../errors'

export const MAX_STOCK = 65535

export interface InventoryItemInput {
  productId: number
  delta: number
}

export interface InventoryInput {
  type: 'in' | 'out'
  items: InventoryItemInput[]
  supplierId?: number
  destinationId?: number
  workerId?: number
  date?: Date
  note?: string | null
  authorId?: number | null
}

export interface InventoryTransactionRow {
  id: number
  type: string
  date: Date
  supplierName: string | null
  destinationName: string | null
  supplierId: number | null
  destinationId: number | null
  workerId: number | null
  note: string | null
  createdAt: Date
  productId: number | null
  authorId: number | null
}

export interface InventoryItemRow {
  id: number
  transactionId: number
  productId: number | null
  productName: string
  productSku: string | null
  delta: number
}

export interface InventoryResult {
  transaction: InventoryTransactionRow
  items: InventoryItemRow[]
  /** resulting product quantities by product id */
  quantities: Record<number, number>
}

/**
 * Creates a приход/расход transaction and applies it to stock atomically.
 * Must run inside an open transaction. Locks the affected product rows in id order,
 * validates stock bounds, writes the ledger rows and updates product.quantity.
 */
export async function createInventoryTransaction(
  client: PoolClient,
  input: InventoryInput,
): Promise<InventoryResult> {
  const { type, items } = input
  const sign = type === 'out' ? -1 : 1

  // Aggregate per-product deltas while keeping the item rows as supplied.
  const totals = new Map<number, number>()
  for (const item of items) {
    totals.set(item.productId, (totals.get(item.productId) ?? 0) + sign * Math.abs(item.delta))
  }
  const productIds = Array.from(totals.keys()).sort((a, b) => a - b)

  let supplierName: string | null = null
  if (input.supplierId !== undefined) {
    const supplier = await client.query<{ name: string }>(
      'SELECT name FROM supplier WHERE id = $1 AND deleted = false',
      [input.supplierId],
    )
    if (!supplier.rows[0]) throw notFound('supplier not found')
    supplierName = supplier.rows[0].name
  }

  let destinationName: string | null = null
  if (input.destinationId !== undefined) {
    const location = await client.query<{ name: string }>(
      'SELECT name FROM location WHERE id = $1 AND deleted = false',
      [input.destinationId],
    )
    if (!location.rows[0]) throw notFound('destination not found')
    destinationName = location.rows[0].name
  }

  if (input.workerId !== undefined) {
    const worker = await client.query<{ id: number }>(
      'SELECT id FROM worker WHERE id = $1 AND deleted = false',
      [input.workerId],
    )
    if (!worker.rows[0]) throw notFound('worker not found')
  }

  // Lock rows in a stable order so concurrent transactions cannot deadlock and stock
  // checks always see the latest committed quantities.
  const locked = await client.query<{ id: number; name: string; sku: string | null; quantity: number }>(
    'SELECT id, name, sku, quantity FROM product WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE',
    [productIds],
  )
  const products = new Map(locked.rows.map((p) => [p.id, p]))
  for (const id of productIds) {
    if (!products.has(id)) throw notFound(`product not found: ${id}`)
  }

  const quantities: Record<number, number> = {}
  for (const id of productIds) {
    const product = products.get(id)!
    const newQty = product.quantity + totals.get(id)!
    if (newQty < 0) {
      throw badRequest(`not enough stock for product ${product.name} (ID: ${id})`)
    }
    if (newQty > MAX_STOCK) {
      throw badRequest(`exceeds max stock ${MAX_STOCK} for product ${product.name} (ID: ${id})`)
    }
    quantities[id] = newQty
  }

  const note = input.note === undefined || input.note === null ? null : input.note.trim() || null

  const txResult = await client.query<InventoryTransactionRow>(
    `INSERT INTO "transaction"
       (type, date, "supplierName", "destinationName", "supplierId", "destinationId", "workerId", note, "authorId", "createdAt")
     VALUES ($1, COALESCE($2::timestamp, ${NOW_UTC}), $3, $4, $5, $6, $7, $8, $9, ${NOW_UTC})
     RETURNING *`,
    [
      type,
      input.date ? toDbTimestamp(input.date) : null,
      supplierName,
      destinationName,
      input.supplierId ?? null,
      input.destinationId ?? null,
      input.workerId ?? null,
      note,
      input.authorId ?? null,
    ],
  )
  const transaction = txResult.rows[0]

  const createdItems: InventoryItemRow[] = []
  for (const item of items) {
    const product = products.get(item.productId)!
    const delta = sign * Math.abs(item.delta)
    const itemResult = await client.query<InventoryItemRow>(
      `INSERT INTO "TransactionItem" ("transactionId", "productId", "productName", "productSku", delta)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [transaction.id, product.id, product.name, product.sku, delta],
    )
    createdItems.push(itemResult.rows[0])
  }

  for (const id of productIds) {
    await client.query(
      `UPDATE product SET quantity = $2, "updatedAt" = ${NOW_UTC} WHERE id = $1`,
      [id, quantities[id]],
    )
  }

  return { transaction, items: createdItems, quantities }
}
