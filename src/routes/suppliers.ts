import { Router } from 'express'
import type { Request, Response } from 'express'
import { NOW_UTC, one, query } from '../db'
import { asyncHandler } from '../errors'
import { requireAdmin } from '../middleware/auth'
import { asBody, isBlank, likePattern, parseId, parseText } from '../lib/validate'
import { normalizePhone } from '../lib/phone'

const router = Router()
const EMAIL_RE = /^\S+@\S+\.\S+$/

// Readable by workers too: the приход form needs the supplier list.
// `search` matches supplier details and supplied product names; response rows carry the
// complete supplied-items list and summary totals so the admin table can expand a row
// into a full supplier card without a second request.
router.get('/api/suppliers', asyncHandler(async (req: Request, res: Response) => {
  const isAdmin = req.dbUser?.role === 'admin'
  const search = String(req.query.search || '').trim().slice(0, 200)
  const pattern = search ? likePattern(search) : null

  // Workers only need the id + name lookup for the приход form.
  if (!isAdmin) {
    const lookup = await query<{ id: number; name: string; phone: string | null; email: string | null; deleted: boolean; createdAt: Date }>(
      'SELECT id, name, phone, email, deleted, "createdAt" FROM supplier WHERE deleted = false ORDER BY id',
    )
    return res.json(lookup)
  }

  const showDeleted = String(req.query.showDeleted || '') === 'true'

  const suppliers = await query<{
    id: number
    name: string
    phone: string | null
    email: string | null
    deleted: boolean
    createdAt: Date
  }>(
    `SELECT s.id, s.name, s.phone, s.email, s.deleted, s."createdAt"
       FROM supplier s
      WHERE ($1::boolean OR s.deleted = false)
        AND ($2::text IS NULL
             OR s.name ILIKE $2
             OR s.phone ILIKE $2
             OR s.email ILIKE $2
             OR EXISTS (
               SELECT 1
                 FROM "transaction" t
                 JOIN "TransactionItem" ti ON ti."transactionId" = t.id
                 LEFT JOIN product p ON p.id = ti."productId"
                WHERE t."supplierId" = s.id AND t.type = 'in'
                  AND (ti."productName" ILIKE $2 OR p.name ILIKE $2 OR ti."productSku" ILIKE $2)
             ))
      ORDER BY s.id`,
    [showDeleted, pattern],
  )

  if (suppliers.length === 0) return res.json([])
  const supplierIds = suppliers.map((s) => s.id)

  // Only aggregate history for the suppliers actually being returned. Grouping falls back
  // to the item snapshot name/unit for products that were hard-deleted after delivery.
  const rows = await query<{
    supplierId: number
    productId: number | null
    productName: string
    unit: string | null
    total: string
    deliveries: number
    lastDate: Date
  }>(
    `SELECT t."supplierId",
            ti."productId",
            COALESCE(p.name, ti."productName") AS "productName",
            p.unit AS unit,
            SUM(ABS(ti.delta))::bigint AS total,
            count(DISTINCT t.id)::int AS deliveries,
            MAX(t.date) AS "lastDate"
       FROM "TransactionItem" ti
       JOIN "transaction" t ON ti."transactionId" = t.id
       LEFT JOIN product p ON p.id = ti."productId"
      WHERE t."supplierId" = ANY($1::int[]) AND t.type = 'in'
      GROUP BY t."supplierId", ti."productId", COALESCE(p.name, ti."productName"), p.unit
      ORDER BY total DESC, "productName" ASC`,
    [supplierIds],
  )

  const deliveryRows = await query<{ supplierId: number; deliveries: number; lastDelivery: Date }>(
    `SELECT "supplierId", count(*)::int AS deliveries, MAX(date) AS "lastDelivery"
       FROM "transaction"
      WHERE "supplierId" = ANY($1::int[]) AND type = 'in'
      GROUP BY "supplierId"`,
    [supplierIds],
  )

  type SuppliedItem = {
    productId: number | null
    name: string
    unit: string
    total: number
    deliveries: number
    lastDate: Date
  }
  const bySupplier = new Map<number, SuppliedItem[]>()
  for (const r of rows) {
    const list = bySupplier.get(r.supplierId) ?? []
    list.push({
      productId: r.productId,
      name: r.productName,
      unit: r.unit || '',
      total: Number(r.total),
      deliveries: r.deliveries,
      lastDate: r.lastDate,
    })
    bySupplier.set(r.supplierId, list)
  }
  const byDelivery = new Map(deliveryRows.map((d) => [d.supplierId, d]))

  res.json(
    suppliers.map((s) => {
      const supplied = bySupplier.get(s.id) ?? []
      const delivery = byDelivery.get(s.id)
      return {
        ...s,
        supplied,
        productsCount: supplied.length,
        totalQuantity: supplied.reduce((sum, item) => sum + item.total, 0),
        deliveries: delivery?.deliveries ?? 0,
        lastDelivery: delivery?.lastDelivery ?? null,
      }
    }),
  )
}))

router.post('/api/suppliers', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const body = asBody(req.body)
  const name = parseText(body.name, 'name', { required: true, max: 200 })!

  const existing = await one<{ id: number }>('SELECT id FROM supplier WHERE name = $1', [name])
  if (existing) return res.status(400).json({ error: 'supplier exists' })

  const phoneStr = isBlank(body.phone) ? '' : String(body.phone).trim()
  const emailStr = isBlank(body.email) ? '' : String(body.email).trim()
  if (!phoneStr && !emailStr) return res.status(400).json({ error: 'phone or email required' })

  const phone = phoneStr ? normalizePhone(phoneStr) : null
  if (emailStr && !EMAIL_RE.test(emailStr)) return res.status(400).json({ error: 'invalid email' })

  const supplier = await one(
    `INSERT INTO supplier (name, phone, email, deleted, "createdAt")
     VALUES ($1, $2, $3, false, ${NOW_UTC})
     RETURNING *`,
    [name, phone, emailStr || null],
  )
  res.json(supplier)
}))

router.delete('/api/suppliers/:id', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  const deleted = await one('UPDATE supplier SET deleted = true WHERE id = $1 RETURNING id', [id])
  if (!deleted) return res.status(404).json({ error: 'supplier not found' })
  res.json({ ok: true })
}))

router.patch('/api/suppliers/:id', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  const body = asBody(req.body)

  const existing = await one<{
    id: number
    name: string
    phone: string | null
    email: string | null
  }>('SELECT id, name, phone, email FROM supplier WHERE id = $1', [id])
  if (!existing) return res.status(404).json({ error: 'supplier not found' })

  let name = existing.name
  if (body.name !== undefined) {
    const next = String(body.name).trim()
    if (!next) return res.status(400).json({ error: 'name required' })
    if (next.length > 200) return res.status(400).json({ error: 'name is too long (max 200)' })
    if (next !== existing.name) {
      const dup = await one<{ id: number }>(
        'SELECT id FROM supplier WHERE name = $1 AND id <> $2 LIMIT 1',
        [next, id],
      )
      if (dup) return res.status(400).json({ error: 'supplier with this name exists' })
    }
    name = next
  }

  let phone = existing.phone
  if (body.phone !== undefined) {
    phone = isBlank(body.phone) ? null : normalizePhone(body.phone)
  }

  let email = existing.email
  if (body.email !== undefined) {
    const next = isBlank(body.email) ? null : String(body.email).trim()
    if (next && !EMAIL_RE.test(next)) return res.status(400).json({ error: 'invalid email' })
    email = next
  }

  const updated = await one(
    'UPDATE supplier SET name = $2, phone = $3, email = $4 WHERE id = $1 RETURNING *',
    [id, name, phone, email],
  )
  res.json(updated)
}))

export { router as suppliersRouter }
