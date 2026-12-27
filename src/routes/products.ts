import { Router } from 'express'
import type { Request, Response } from 'express'
import { NOW_UTC, one, query, tx } from '../db'
import { badRequest, asyncHandler } from '../errors'
import { requireAdmin, requireInventoryWrite } from '../middleware/auth'
import {
  asBody,
  intQuery,
  isBlank,
  likePattern,
  parseDate,
  parseId,
  parseOptionalIntInRange,
  parseText,
} from '../lib/validate'
import { MAX_STOCK, createInventoryTransaction } from '../services/inventory'

const router = Router()
const MAX_INT = 2_147_483_647

router.get('/api/products', asyncHandler(async (req: Request, res: Response) => {
  const search = String(req.query.search || '').trim().slice(0, 200)
  const page = intQuery(req.query.page, 1, 1, 1_000_000_000)
  const limit = intQuery(req.query.limit, 100, 1, 500)
  const offset = (page - 1) * limit

  const pattern = search ? likePattern(search) : null

  const countRow = await one<{ count: number }>(
    `SELECT count(*)::int AS count
       FROM product p
      WHERE ($1::text IS NULL
             OR p.name ILIKE $1
             OR p.sku ILIKE $1
             OR EXISTS (
               SELECT 1
                 FROM "TransactionItem" si
                 JOIN "transaction" st ON st.id = si."transactionId"
                 LEFT JOIN supplier ss ON ss.id = st."supplierId"
                WHERE si."productId" = p.id
                  AND st.type = 'in'
                  AND (ss.name ILIKE $1 OR st."supplierName" ILIKE $1)
             ))`,
    [pattern],
  )
  const total = countRow?.count ?? 0

  // Latest incoming supplier per product (display column) + aggregated supplier list below.
  const rows = await query<{
    id: number
    name: string
    unit: string
    quantity: number
    sku: string | null
    updatedAt: Date
    supplierName: string | null
    supplied: Array<{ supplierId: number; name: string; total: number; lastDate: string }>
  }>(
    `SELECT p.id, p.name, p.unit, p.quantity, p.sku, p."updatedAt",
            COALESCE(ti_last."supplierName", s.name) AS "supplierName"
       FROM product p
       LEFT JOIN (
         SELECT DISTINCT ON (ti."productId") ti."productId", t."supplierId", t."supplierName"
           FROM "TransactionItem" ti
           JOIN "transaction" t ON ti."transactionId" = t.id
          WHERE t.type = 'in' AND t."supplierId" IS NOT NULL
          ORDER BY ti."productId", t.date DESC, t.id DESC
       ) ti_last ON ti_last."productId" = p.id
       LEFT JOIN supplier s ON s.id = ti_last."supplierId"
      WHERE ($1::text IS NULL
             OR p.name ILIKE $1
             OR p.sku ILIKE $1
             OR EXISTS (
               SELECT 1
                 FROM "TransactionItem" si
                 JOIN "transaction" st ON st.id = si."transactionId"
                 LEFT JOIN supplier ss ON ss.id = st."supplierId"
                WHERE si."productId" = p.id
                  AND st.type = 'in'
                  AND (ss.name ILIKE $1 OR st."supplierName" ILIKE $1)
             ))
      ORDER BY p."updatedAt" DESC, p.id DESC
      LIMIT $2 OFFSET $3`,
    [pattern, limit, offset],
  )

  const productIds = rows.map((r) => r.id)
  const suppliedByProduct = new Map<number, Array<{ supplierId: number; name: string; total: number; lastDate: string }>>()
  if (productIds.length > 0) {
    const supplyRows = await query<{
      supplierId: number
      productId: number
      supplierName: string
      total: string
      lastDate: Date
    }>(
      `SELECT t."supplierId", ti."productId", s.name AS "supplierName",
              SUM(ABS(ti.delta))::bigint AS total, MAX(t.date) AS "lastDate"
         FROM "TransactionItem" ti
         JOIN "transaction" t ON ti."transactionId" = t.id
         JOIN supplier s ON s.id = t."supplierId"
        WHERE t.type = 'in' AND t."supplierId" IS NOT NULL AND ti."productId" = ANY($1::int[])
        GROUP BY t."supplierId", ti."productId", s.name`,
      [productIds],
    )
    for (const r of supplyRows) {
      const list = suppliedByProduct.get(r.productId) ?? []
      list.push({
        supplierId: r.supplierId,
        name: r.supplierName,
        total: Number(r.total),
        lastDate: r.lastDate instanceof Date ? r.lastDate.toISOString() : String(r.lastDate),
      })
      suppliedByProduct.set(r.productId, list)
    }
  }

  const items = rows.map((p) => ({
    ...p,
    supplied: (suppliedByProduct.get(p.id) ?? []).sort((a, b) => b.lastDate.localeCompare(a.lastDate)),
  }))

  res.json({ page, limit, total, items })
}))

router.post('/api/products', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const body = asBody(req.body)
  const displayName = parseText(body.name, 'name', { required: true, max: 200 })!
  const unit = body.unit === undefined || body.unit === null ? '' : String(body.unit).trim()
  const quantity = isBlank(body.quantity) ? 0 : parseOptionalIntInRange(body.quantity, 'quantity', 0, MAX_STOCK)!
  const supplierId = parseOptionalIntInRange(body.supplierId, 'supplierId', 1, MAX_INT)
  const nameNormalized = displayName.toLowerCase()

  const exists = await one<{ id: number }>(
    'SELECT id FROM product WHERE "nameNormalized" = $1 LIMIT 1',
    [nameNormalized],
  )
  if (exists) return res.status(400).json({ error: 'product with this name exists' })

  const authorId = req.dbUser?.id ?? null
  const product = await tx(async (client) => {
    // Start at zero: the initial stock is applied by the ledger transaction below
    // (same row lock + bounds logic as any other приход).
    const created = await client.query(
      `INSERT INTO product (name, "nameNormalized", unit, quantity, sku, "createdAt", "updatedAt")
       VALUES ($1, $2, $3, 0, NULL, ${NOW_UTC}, ${NOW_UTC})
       RETURNING *`,
      [displayName, nameNormalized, unit],
    )
    const id = created.rows[0].id
    if (quantity > 0) {
      await createInventoryTransaction(client, {
        type: 'in',
        items: [{ productId: id, delta: quantity }],
        supplierId,
        authorId,
      })
      const fresh = await client.query('SELECT * FROM product WHERE id = $1', [id])
      return fresh.rows[0]
    }
    return created.rows[0]
  })

  res.json(product)
}))

router.post('/api/products/:id/adjust', requireInventoryWrite, asyncHandler(async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  const body = asBody(req.body)
  const type = body.type
  if (type !== 'in' && type !== 'out') {
    return res.status(400).json({ error: 'type must be in|out' })
  }
  const delta = parseOptionalIntInRange(body.delta, 'delta', 1, 1_000_000_000)
  if (delta === undefined) {
    return res.status(400).json({ error: 'delta must be a positive integer' })
  }
  const supplierId = parseOptionalIntInRange(body.supplierId, 'supplierId', 1, MAX_INT)
  const destinationId = parseOptionalIntInRange(body.destinationId, 'destinationId', 1, MAX_INT)
  const workerId = parseOptionalIntInRange(body.workerId, 'workerId', 1, MAX_INT)
  const date = parseDate(body.date, 'date')
  const note = body.note === undefined || body.note === null ? null : String(body.note)

  const result = await tx((client) =>
    createInventoryTransaction(client, {
      type,
      items: [{ productId: id, delta }],
      supplierId,
      destinationId,
      workerId,
      date,
      note,
      authorId: req.dbUser?.id ?? null,
    }),
  )

  res.json({ transaction: result.transaction, newQty: result.quantities[id] })
}))

router.delete('/api/products/:id', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  const purge = String(req.query.purge || 'false') === 'true'

  const product = await one<{ id: number }>('SELECT id FROM product WHERE id = $1', [id])
  if (!product) return res.status(404).json({ error: 'product not found' })

  if (purge) {
    await tx(async (client) => {
      const linked = await client.query<{ transactionId: number }>(
        'SELECT DISTINCT "transactionId" FROM "TransactionItem" WHERE "productId" = $1',
        [id],
      )
      const ids = linked.rows.map((r) => r.transactionId)
      await client.query('DELETE FROM "TransactionItem" WHERE "productId" = $1', [id])
      if (ids.length > 0) {
        // Remove only transactions that became empty, in one statement.
        await client.query(
          `DELETE FROM "transaction" t
            WHERE t.id = ANY($1::int[])
              AND NOT EXISTS (SELECT 1 FROM "TransactionItem" ti WHERE ti."transactionId" = t.id)`,
          [ids],
        )
      }
      await client.query('DELETE FROM product WHERE id = $1', [id])
    })
    return res.json({ ok: true, purged: true })
  }

  await query('DELETE FROM product WHERE id = $1', [id])
  res.json({ ok: true, purged: false })
}))

router.patch('/api/products/:id', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  const body = asBody(req.body)

  const product = await one<{ id: number; name: string; nameNormalized: string; unit: string }>(
    'SELECT id, name, "nameNormalized", unit FROM product WHERE id = $1',
    [id],
  )
  if (!product) return res.status(404).json({ error: 'product not found' })

  let name = product.name
  let nameNormalized = product.nameNormalized
  const unit = body.unit !== undefined ? String(body.unit ?? '') : product.unit

  if (body.name !== undefined) {
    const displayName = String(body.name).trim()
    if (!displayName) return res.status(400).json({ error: 'name cannot be empty' })
    if (displayName.length > 200) throw badRequest('name is too long (max 200)')
    const nextNormalized = displayName.toLowerCase()
    if (nextNormalized !== product.nameNormalized) {
      const dup = await one<{ id: number }>(
        'SELECT id FROM product WHERE "nameNormalized" = $1 AND id <> $2 LIMIT 1',
        [nextNormalized, id],
      )
      if (dup) return res.status(400).json({ error: 'product with this name already exists' })
      name = displayName
      nameNormalized = nextNormalized
    }
  }

  if (name === product.name && nameNormalized === product.nameNormalized && unit === product.unit) {
    return res.json(product)
  }

  const updated = await one(
    `UPDATE product
        SET name = $2, "nameNormalized" = $3, unit = $4, "updatedAt" = ${NOW_UTC}
      WHERE id = $1
      RETURNING *`,
    [id, name, nameNormalized, unit],
  )
  res.json(updated)
}))

export { router as productsRouter }
