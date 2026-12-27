import { Router } from 'express'
import type { Request, Response } from 'express'
import { NOW_UTC, one, query } from '../db'
import { asyncHandler } from '../errors'
import { requireAdmin } from '../middleware/auth'
import { asBody, isBlank, likePattern, parseId, parseText } from '../lib/validate'

const router = Router()
const SORT_FIELDS = ['id', 'name', 'city', 'district', 'address']

function nullable(value: unknown): string | null {
  return isBlank(value) ? null : String(value).trim()
}

// Readable by workers too: the расход form needs the destination list.
router.get('/api/locations', asyncHandler(async (req: Request, res: Response) => {
  const showDeleted = req.dbUser?.role === 'admin' && String(req.query.showDeleted || '') === 'true'
  const search = String(req.query.search || '').trim().slice(0, 200)
  const requestedSort = String(req.query.sort || 'id').trim()
  const sort = SORT_FIELDS.includes(requestedSort) ? requestedSort : 'id'
  const sortDir = String(req.query.sortDir || 'asc').trim().toLowerCase() === 'desc' ? 'DESC' : 'ASC'

  const conditions: string[] = []
  const params: unknown[] = []
  if (!showDeleted) conditions.push('deleted = false')
  if (search) {
    params.push(likePattern(search))
    const p = `$${params.length}`
    conditions.push(`(name ILIKE ${p} OR city ILIKE ${p} OR district ILIKE ${p} OR address ILIKE ${p})`)
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''

  const locations = await query(
    `SELECT id, name, city, district, address, deleted, "createdAt"
       FROM location
       ${where}
      ORDER BY "${sort}" ${sortDir}, id ASC`,
    params,
  )
  res.json(locations)
}))

router.post('/api/locations', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const body = asBody(req.body)
  const name = parseText(body.name, 'name', { required: true, max: 200 })!

  const existing = await one<{ id: number }>('SELECT id FROM location WHERE name = $1', [name])
  if (existing) return res.status(400).json({ error: 'location exists' })

  const location = await one(
    `INSERT INTO location (name, city, district, address, deleted, "createdAt")
     VALUES ($1, $2, $3, $4, false, ${NOW_UTC})
     RETURNING *`,
    [name, nullable(body.city), nullable(body.district), nullable(body.address)],
  )
  res.json(location)
}))

router.delete('/api/locations/:id', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  const deleted = await one('UPDATE location SET deleted = true WHERE id = $1 RETURNING id', [id])
  if (!deleted) return res.status(404).json({ error: 'location not found' })
  res.json({ ok: true })
}))

router.patch('/api/locations/:id', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  const body = asBody(req.body)

  const existing = await one<{
    id: number
    name: string
    city: string | null
    district: string | null
    address: string | null
  }>('SELECT id, name, city, district, address FROM location WHERE id = $1', [id])
  if (!existing) return res.status(404).json({ error: 'location not found' })

  let name = existing.name
  if (body.name !== undefined) {
    const next = String(body.name).trim()
    if (!next) return res.status(400).json({ error: 'name required' })
    if (next.length > 200) return res.status(400).json({ error: 'name is too long (max 200)' })
    if (next !== existing.name) {
      const dup = await one<{ id: number }>(
        'SELECT id FROM location WHERE name = $1 AND id <> $2 LIMIT 1',
        [next, id],
      )
      if (dup) return res.status(400).json({ error: 'location exists' })
    }
    name = next
  }

  const updated = await one(
    `UPDATE location
        SET name = $2, city = $3, district = $4, address = $5
      WHERE id = $1
      RETURNING *`,
    [
      id,
      name,
      body.city !== undefined ? nullable(body.city) : existing.city,
      body.district !== undefined ? nullable(body.district) : existing.district,
      body.address !== undefined ? nullable(body.address) : existing.address,
    ],
  )
  res.json(updated)
}))

export { router as locationsRouter }
