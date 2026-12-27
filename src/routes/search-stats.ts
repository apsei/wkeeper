import { Router } from 'express'
import type { Request, Response } from 'express'
import { one, query, toDbTimestamp } from '../db'
import { startOfDay } from '../dateUtils'
import { asyncHandler } from '../errors'
import { requireAdmin } from '../middleware/auth'
import { likePattern } from '../lib/validate'

const router = Router()

// Dashboard KPI cards: available to every authenticated user (workers see their dashboard).
router.get('/api/stats', asyncHandler(async (_req: Request, res: Response) => {
  const today = toDbTimestamp(startOfDay(new Date()))
  const stats = await one<{
    totalProducts: number
    todayTransactions: number
    lastActivity: Date | null
  }>(
    `SELECT (SELECT count(*)::int FROM product) AS "totalProducts",
            (SELECT count(*)::int FROM "transaction" WHERE date >= $1::timestamp) AS "todayTransactions",
            (SELECT max(date) FROM "transaction") AS "lastActivity"`,
    [today],
  )
  res.json(stats ?? { totalProducts: 0, todayTransactions: 0, lastActivity: null })
}))

// Entity lookup used by the admin transactions page. Soft-deleted counterparties and
// workers stay searchable (flagged `deleted`) because their history is still in the journal.
router.get('/api/search', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const q = String(req.query.q || '').trim().slice(0, 200)
  if (!q) return res.json({ items: [] })
  const pattern = likePattern(q)

  const [products, suppliers, locations, workers] = await Promise.all([
    query<{ id: number; name: string }>(
      'SELECT id, name FROM product WHERE name ILIKE $1 OR sku ILIKE $1 ORDER BY name LIMIT 20',
      [pattern],
    ),
    query<{ id: number; name: string; deleted: boolean }>(
      'SELECT id, name, deleted FROM supplier WHERE name ILIKE $1 OR phone ILIKE $1 OR email ILIKE $1 ORDER BY deleted ASC, name ASC LIMIT 20',
      [pattern],
    ),
    query<{ id: number; name: string; deleted: boolean }>(
      `SELECT id, name, deleted FROM location
        WHERE name ILIKE $1 OR city ILIKE $1 OR district ILIKE $1 OR address ILIKE $1
        ORDER BY deleted ASC, name ASC LIMIT 20`,
      [pattern],
    ),
    query<{ id: number; name: string; deleted: boolean }>(
      'SELECT id, "fullName" AS name, deleted FROM worker WHERE "fullName" ILIKE $1 OR phone ILIKE $1 ORDER BY deleted ASC, "fullName" ASC LIMIT 20',
      [pattern],
    ),
  ])

  res.json({
    items: [
      ...products.map((p) => ({ type: 'product', id: p.id, name: p.name, deleted: false })),
      ...suppliers.map((s) => ({ type: 'supplier', id: s.id, name: s.name, deleted: s.deleted })),
      ...locations.map((l) => ({ type: 'destination', id: l.id, name: l.name, deleted: l.deleted })),
      ...workers.map((w) => ({ type: 'worker', id: w.id, name: w.name, deleted: w.deleted })),
    ],
  })
}))

export { router as searchStatsRouter }
