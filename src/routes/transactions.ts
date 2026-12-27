import { Router } from 'express'
import type { Request, Response } from 'express'
import { one, query, tx } from '../db'
import { asyncHandler, badRequest } from '../errors'
import { requireAdmin, requireInventoryWrite } from '../middleware/auth'
import {
  asBody,
  intQuery,
  isBlank,
  likePattern,
  parseDate,
  parseId,
  parseOptionalIntInRange,
  toInt,
} from '../lib/validate'
import { createInventoryTransaction } from '../services/inventory'
import type { InventoryItemInput } from '../services/inventory'

const router = Router()
const MAX_INT = 2_147_483_647
const MAX_ITEMS = 500

interface FlatRow {
  tx_id: number
  date: Date
  type: string
  note: string | null
  tx_supplier_id: number | null
  tx_supplier_name: string | null
  s_name: string | null
  tx_destination_id: number | null
  tx_destination_name: string | null
  d_name: string | null
  tx_worker_id: number | null
  ti_product_id: number | null
  ti_product_name: string
  ti_delta: number
  p_id: number | null
  p_name: string | null
  w_id: number | null
  w_full_name: string | null
  author_username: string | null
  edit_count: number
}

const FLAT_SELECT = `
  SELECT t.id AS tx_id, t.date, t.type, t.note,
         t."supplierId" AS tx_supplier_id, t."supplierName" AS tx_supplier_name, s.name AS s_name,
         t."destinationId" AS tx_destination_id, t."destinationName" AS tx_destination_name, d.name AS d_name,
         t."workerId" AS tx_worker_id,
         ti."productId" AS ti_product_id, ti."productName" AS ti_product_name, ti.delta AS ti_delta,
         p.id AS p_id, p.name AS p_name,
         w.id AS w_id, w."fullName" AS w_full_name,
         a.username AS author_username,
         (SELECT count(*)::int FROM "TransactionEdit" te WHERE te."transactionId" = t.id) AS edit_count
    FROM "transaction" t
    JOIN "TransactionItem" ti ON ti."transactionId" = t.id
    LEFT JOIN product p ON p.id = ti."productId"
    LEFT JOIN worker w ON w.id = t."workerId"
    LEFT JOIN supplier s ON s.id = t."supplierId"
    LEFT JOIN location d ON d.id = t."destinationId"
    LEFT JOIN "User" a ON a.id = t."authorId"
`

/** Flattens a transaction row to the item-level shape the frontend consumes. */
function mapFlat(r: FlatRow, includeRefs: boolean) {
  const row: Record<string, unknown> = {
    id: r.tx_id,
    date: r.date,
    type: r.type,
    productId: r.ti_product_id,
    productName: r.ti_product_name,
    delta: r.ti_delta,
    supplierId: r.tx_supplier_id,
    supplierName: r.tx_supplier_name || r.s_name,
    destinationId: r.tx_destination_id,
    destinationName: r.tx_destination_name || r.d_name,
    workerId: r.tx_worker_id,
    workerUsername: null,
    workerName: r.w_full_name || null,
    authorUsername: r.author_username || null,
    note: r.note,
    editCount: r.edit_count,
    product: r.p_id !== null ? { id: r.p_id, name: r.p_name } : null,
    worker: r.w_id !== null ? { id: r.w_id, fullName: r.w_full_name } : null,
  }
  if (includeRefs) {
    row.supplier = r.tx_supplier_id !== null ? { id: r.tx_supplier_id, name: r.s_name } : null
    row.destination = r.tx_destination_id !== null ? { id: r.tx_destination_id, name: r.d_name } : null
  }
  return row
}

// Latest activity for the dashboard — readable by workers too.
router.get('/api/transactions/recent', asyncHandler(async (_req: Request, res: Response) => {
  const rows = await query<FlatRow>(
    `${FLAT_SELECT}
       JOIN (
         SELECT * FROM "transaction" ORDER BY date DESC, id DESC LIMIT 5
       ) latest ON latest.id = t.id
      ORDER BY t.date DESC, t.id DESC, ti.id ASC`,
  )
  res.json(rows.map((r) => mapFlat(r, true)))
}))

const MAX_JOURNAL_LIMIT = 500

interface JournalRow {
  id: number
  date: Date
  type: string
  note: string | null
  supplierId: number | null
  supplierName: string | null
  s_name: string | null
  destinationId: number | null
  destinationName: string | null
  d_name: string | null
  workerId: number | null
  w_name: string | null
  author_username: string | null
  edit_count: number
  product_names: string | null
  total_delta: number
  items: Array<Record<string, unknown>> | null
}

// Full transaction journal — admin only. One row per transaction with nested items;
// filtering, sorting and pagination all happen in SQL before LIMIT, so `total`, pages
// and page contents are measured in the same unit (transactions).
router.get('/api/transactions', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const sort = String(req.query.sort || 'date_desc')
  const searchProduct = isBlank(req.query.searchProduct) ? undefined : String(req.query.searchProduct).trim().slice(0, 200)
  const entityType = isBlank(req.query.entityType) ? undefined : String(req.query.entityType)
  const entityId = isBlank(req.query.entityId) ? undefined : parseId(req.query.entityId, 'entityId')
  const search = isBlank(req.query.search) ? undefined : String(req.query.search).trim().slice(0, 200)
  const productId = isBlank(req.query.productId) ? undefined : parseId(req.query.productId, 'productId')
  const page = intQuery(req.query.page, 1, 1, 1_000_000_000)
  const rawLimit = toInt(Array.isArray(req.query.limit) ? req.query.limit[0] : req.query.limit)
  const limit = rawLimit !== null && rawLimit > 0 ? Math.min(MAX_JOURNAL_LIMIT, rawLimit) : 200

  const conds: string[] = []
  const params: unknown[] = []
  const addParam = (value: unknown): string => {
    params.push(value)
    return `$${params.length}`
  }

  if (productId !== undefined) {
    conds.push(`EXISTS (SELECT 1 FROM "TransactionItem" fi WHERE fi."transactionId" = t.id AND fi."productId" = ${addParam(productId)})`)
  } else if (searchProduct) {
    // Match the item snapshot as well as the live product row: hard-deleted products
    // keep their name on TransactionItem and must stay searchable in history.
    const sp = addParam(likePattern(searchProduct))
    conds.push(`EXISTS (
      SELECT 1 FROM "TransactionItem" fi LEFT JOIN product fp ON fp.id = fi."productId"
       WHERE fi."transactionId" = t.id
         AND (fi."productName" ILIKE ${sp} OR fp.name ILIKE ${sp} OR fi."productSku" ILIKE ${sp})
    )`)
  }

  if (entityType && entityId !== undefined) {
    if (entityType === 'product') {
      conds.push(`EXISTS (SELECT 1 FROM "TransactionItem" fi WHERE fi."transactionId" = t.id AND fi."productId" = ${addParam(entityId)})`)
    } else if (entityType === 'supplier') {
      conds.push(`t."supplierId" = ${addParam(entityId)}`)
    } else if (entityType === 'destination') {
      conds.push(`t."destinationId" = ${addParam(entityId)}`)
    } else if (entityType === 'worker') {
      conds.push(`t."workerId" = ${addParam(entityId)}`)
    }
  } else if (search) {
    // Search everything the journal row displays. Names come from both the live
    // directory rows (renamed entities) and the immutable snapshot columns
    // (deleted entities: hard-deleted products, soft-deleted counterparties and workers).
    const p = addParam(likePattern(search))
    conds.push(`(
      EXISTS (
        SELECT 1 FROM "TransactionItem" fi LEFT JOIN product fp ON fp.id = fi."productId"
         WHERE fi."transactionId" = t.id
           AND (fi."productName" ILIKE ${p} OR fp.name ILIKE ${p} OR fi."productSku" ILIKE ${p})
      )
      OR t."supplierName" ILIKE ${p}
      OR EXISTS (SELECT 1 FROM supplier fs WHERE fs.id = t."supplierId" AND fs.name ILIKE ${p})
      OR t."destinationName" ILIKE ${p}
      OR EXISTS (SELECT 1 FROM location fd WHERE fd.id = t."destinationId" AND fd.name ILIKE ${p})
      OR EXISTS (SELECT 1 FROM worker fw WHERE fw.id = t."workerId" AND fw."fullName" ILIKE ${p})
      OR EXISTS (SELECT 1 FROM "User" fa WHERE fa.id = t."authorId" AND fa.username ILIKE ${p})
      OR t.note ILIKE ${p}
    )`)
  }

  const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : ''
  const totalRow = await one<{ total: number }>(
    `SELECT count(*)::int AS total FROM "transaction" t ${whereSql}`,
    params,
  )
  const total = totalRow?.total ?? 0

  const orderBy: Record<string, string> = {
    date_asc: 't.date ASC, t.id ASC',
    date_desc: 't.date DESC, t.id DESC',
    worker_asc: 'w."fullName" ASC NULLS LAST, t.date DESC, t.id DESC',
    worker_desc: 'w."fullName" DESC NULLS LAST, t.date DESC, t.id DESC',
    type_asc: 't.type ASC, t.date DESC, t.id DESC',
    type_desc: 't.type DESC, t.date DESC, t.id DESC',
    product_asc: 'tx_agg.names ASC NULLS LAST, t.date DESC, t.id DESC',
    product_desc: 'tx_agg.names DESC NULLS LAST, t.date DESC, t.id DESC',
    quantity_asc: 'tx_agg.total ASC, t.date DESC, t.id DESC',
    quantity_desc: 'tx_agg.total DESC, t.date DESC, t.id DESC',
  }
  const orderSql = orderBy[sort] ?? orderBy.date_desc

  const limitParam = addParam(limit)
  const offsetParam = addParam((page - 1) * limit)
  const rows = await query<JournalRow>(
    `SELECT t.id, t.date, t.type, t.note,
            t."supplierId", t."supplierName", s.name AS s_name,
            t."destinationId", t."destinationName", d.name AS d_name,
            t."workerId", w."fullName" AS w_name, a.username AS author_username,
            (SELECT count(*)::int FROM "TransactionEdit" te WHERE te."transactionId" = t.id) AS edit_count,
            tx_agg.names AS product_names, tx_agg.total AS total_delta, tx_agg.items
       FROM "transaction" t
       LEFT JOIN supplier s ON s.id = t."supplierId"
       LEFT JOIN location d ON d.id = t."destinationId"
       LEFT JOIN worker w ON w.id = t."workerId"
       LEFT JOIN "User" a ON a.id = t."authorId"
       LEFT JOIN LATERAL (
         SELECT string_agg(ti."productName", ', ' ORDER BY ti.id) AS names,
                COALESCE(SUM(ABS(ti.delta)), 0)::int AS total,
                COALESCE(json_agg(json_build_object(
                  'id', ti.id,
                  'productId', ti."productId",
                  'productName', ti."productName",
                  'productSku', ti."productSku",
                  'delta', ti.delta,
                  'product', CASE WHEN p.id IS NOT NULL THEN json_build_object('id', p.id, 'name', p.name) ELSE NULL END
                ) ORDER BY ti.id), '[]'::json) AS items
           FROM "TransactionItem" ti
           LEFT JOIN product p ON p.id = ti."productId"
          WHERE ti."transactionId" = t.id
       ) tx_agg ON true
       ${whereSql}
      ORDER BY ${orderSql}
      LIMIT ${limitParam} OFFSET ${offsetParam}`,
    params,
  )

  const items = rows.map((r) => ({
    id: r.id,
    date: r.date,
    type: r.type,
    productName: r.product_names ?? '',
    delta: r.total_delta,
    supplierId: r.supplierId,
    supplierName: r.supplierName || r.s_name,
    supplier: r.supplierId !== null ? { id: r.supplierId, name: r.s_name } : null,
    destinationId: r.destinationId,
    destinationName: r.destinationName || r.d_name,
    destination: r.destinationId !== null ? { id: r.destinationId, name: r.d_name } : null,
    workerId: r.workerId,
    workerName: r.w_name || null,
    workerUsername: null,
    worker: r.workerId !== null ? { id: r.workerId, fullName: r.w_name } : null,
    authorUsername: r.author_username || null,
    note: r.note,
    editCount: r.edit_count,
    items: r.items ?? [],
  }))

  res.json({ page, limit, total, items })
}))

interface ParsedInventoryBody {
  type: 'in' | 'out'
  items: InventoryItemInput[]
  supplierId?: number
  destinationId?: number
  workerId?: number
  date?: Date
  note: string | null
}

function parseInventoryBody(body: Record<string, unknown>): ParsedInventoryBody {
  const type = body.type
  if (type !== 'in' && type !== 'out') throw badRequest('type must be in|out')
  if (!Array.isArray(body.items) || body.items.length === 0) throw badRequest('items required')
  if (body.items.length > MAX_ITEMS) throw badRequest(`too many items (max ${MAX_ITEMS})`)

  const items: InventoryItemInput[] = body.items.map((raw) => {
    const it = asBody(raw)
    const productId = toInt(it.productId)
    if (productId === null || productId <= 0) throw badRequest('invalid productId in items')
    const delta = toInt(it.delta)
    if (delta === null || delta <= 0) throw badRequest('each delta must be positive integer')
    return { productId, delta }
  })

  return {
    type,
    items,
    supplierId: parseOptionalIntInRange(body.supplierId, 'supplierId', 1, MAX_INT),
    destinationId: parseOptionalIntInRange(body.destinationId, 'destinationId', 1, MAX_INT),
    workerId: parseOptionalIntInRange(body.workerId, 'workerId', 1, MAX_INT),
    date: parseDate(body.date, 'date'),
    note: body.note === undefined || body.note === null ? null : String(body.note),
  }
}

/** Shared handler: both POST /api/transactions and /bulk-adjust create a приход/расход. */
async function handleCreateTransaction(req: Request, res: Response) {
  const input = parseInventoryBody(asBody(req.body))
  const result = await tx((client) =>
    createInventoryTransaction(client, { ...input, authorId: req.dbUser?.id ?? null }),
  )
  res.json({ transaction: result.transaction, items: result.items })
}

// Workers + admins: приход/расход.
router.post('/api/transactions/bulk-adjust', requireInventoryWrite, asyncHandler(handleCreateTransaction))
router.post('/api/transactions', requireInventoryWrite, asyncHandler(handleCreateTransaction))

// Note edits are admin-only and recorded as their own TransactionEdit entity.
router.patch('/api/transactions/:id', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  const body = asBody(req.body)

  let note: string | null
  if (body.note === undefined || body.note === null) {
    note = null
  } else if (typeof body.note !== 'string') {
    throw badRequest('note must be a string or null')
  } else {
    if (body.note.length > 2000) throw badRequest('note is too long (max 2000)')
    note = body.note
  }

  const updated = await tx(async (client) => {
    const current = await client.query<{ id: number; note: string | null }>(
      'SELECT id, note FROM "transaction" WHERE id = $1 FOR UPDATE',
      [id],
    )
    if (!current.rows[0]) return null
    const oldNote = current.rows[0].note

    const result = await client.query(
      'UPDATE "transaction" SET note = $2 WHERE id = $1 RETURNING *',
      [id, note],
    )
    if ((oldNote ?? null) !== note) {
      await client.query(
        `INSERT INTO "TransactionEdit" ("transactionId", "userId", username, action, "beforeData", "afterData")
         VALUES ($1, $2, $3, 'note', $4::jsonb, $5::jsonb)`,
        [
          id,
          req.dbUser?.id ?? null,
          req.dbUser?.username ?? null,
          JSON.stringify({ note: oldNote }),
          JSON.stringify({ note }),
        ],
      )
    }
    return result.rows[0]
  })

  if (!updated) return res.status(404).json({ error: 'transaction not found' })
  res.json(updated)
}))

router.get('/api/transactions/:id/edits', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  const transaction = await one<{ id: number }>('SELECT id FROM "transaction" WHERE id = $1', [id])
  if (!transaction) return res.status(404).json({ error: 'transaction not found' })

  const edits = await query(
    `SELECT id, "transactionId", "userId", username, action, "beforeData", "afterData", "editedAt"
       FROM "TransactionEdit"
      WHERE "transactionId" = $1
      ORDER BY id`,
    [id],
  )
  res.json(edits)
}))

export { router as transactionsRouter }
