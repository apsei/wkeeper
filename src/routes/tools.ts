import { Router } from 'express'
import type { Request, Response } from 'express'
import { NOW_UTC, one, query, tx } from '../db'
import { asyncHandler, badRequest, notFound } from '../errors'
import { requireAdmin } from '../middleware/auth'
import { asBody, likePattern, parseId, parseOptionalIntInRange, parseText } from '../lib/validate'

const router = Router()
const MAX_TOOL_QTY = 1_000_000

router.use('/api/tools', requireAdmin)

router.get('/api/tools', asyncHandler(async (req: Request, res: Response) => {
  const search = String(req.query.search || '').trim().slice(0, 200)
  const pattern = search ? likePattern(search) : null
  const tools = await query<{ id: number; assignments: Array<Record<string, unknown>> }>(
    `SELECT t.id, t.name, t."totalQuantity", t."availableQuantity", t.deleted, t."createdAt", t."updatedAt"
       FROM tool t
      WHERE t.deleted = false
        AND ($1::text IS NULL
             OR t.name ILIKE $1
             OR EXISTS (
               SELECT 1
                 FROM "ToolAssignment" ta
                 JOIN worker w ON w.id = ta."workerId"
                WHERE ta."toolId" = t.id
                  AND ta."returnedAt" IS NULL
                  AND (w."fullName" ILIKE $1 OR w.phone ILIKE $1 OR w.position ILIKE $1)
             ))
      ORDER BY t.name ASC, t.id ASC`,
    [pattern],
  )
  if (tools.length === 0) return res.json(tools)

  const assignmentRows = await query<{
    id: number
    toolId: number
    workerId: number
    quantity: number
    assignedAt: Date
    returnedAt: Date | null
    w_id: number
    w_fullName: string
    w_phone: string | null
    w_position: string | null
    w_deleted: boolean
    w_createdAt: Date
  }>(
    `SELECT ta.id, ta."toolId", ta."workerId", ta.quantity, ta."assignedAt", ta."returnedAt",
            w.id AS "w_id", w."fullName" AS "w_fullName", w.phone AS "w_phone", w.position AS "w_position",
            w.deleted AS "w_deleted", w."createdAt" AS "w_createdAt"
       FROM "ToolAssignment" ta
       JOIN worker w ON w.id = ta."workerId"
      WHERE ta."returnedAt" IS NULL AND ta."toolId" = ANY($1::int[])
      ORDER BY ta.id`,
    [tools.map((t) => t.id)],
  )

  const byTool = new Map<number, Array<Record<string, unknown>>>()
  for (const a of assignmentRows) {
    const list = byTool.get(a.toolId) ?? []
    list.push({
      id: a.id,
      toolId: a.toolId,
      workerId: a.workerId,
      quantity: a.quantity,
      assignedAt: a.assignedAt,
      returnedAt: a.returnedAt,
      worker: {
        id: a.w_id,
        fullName: a.w_fullName,
        phone: a.w_phone,
        position: a.w_position,
        deleted: a.w_deleted,
        createdAt: a.w_createdAt,
      },
    })
    byTool.set(a.toolId, list)
  }

  res.json(tools.map((t) => ({ ...t, assignments: byTool.get(t.id) ?? [] })))
}))

router.post('/api/tools', asyncHandler(async (req: Request, res: Response) => {
  const body = asBody(req.body)
  const name = parseText(body.name, 'Name', { required: true, max: 200 })!
  const totalQuantity = parseOptionalIntInRange(body.totalQuantity, 'totalQuantity', 1, MAX_TOOL_QTY) ?? 1

  const tool = await one(
    `INSERT INTO tool (name, "totalQuantity", "availableQuantity", deleted, "createdAt", "updatedAt")
     VALUES ($1, $2, $2, false, ${NOW_UTC}, ${NOW_UTC})
     RETURNING *`,
    [name, totalQuantity],
  )
  res.json(tool)
}))

router.patch('/api/tools/:id', asyncHandler(async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  const body = asBody(req.body)
  const name = parseText(body.name, 'Name', { required: true, max: 200 })!
  const newTotal = parseOptionalIntInRange(body.totalQuantity, 'totalQuantity', 1, MAX_TOOL_QTY)

  const tool = await tx(async (client) => {
    const currentRes = await client.query(
      `SELECT id, "totalQuantity", "availableQuantity" FROM tool WHERE id = $1 FOR UPDATE`,
      [id],
    )
    const current = currentRes.rows[0]
    if (!current) throw notFound('Tool not found')

    const issued = current.totalQuantity - current.availableQuantity
    if (newTotal !== undefined && newTotal < issued) {
      throw badRequest(
        `Cannot reduce total quantity below ${issued}. Currently ${issued} units are issued to workers.`,
      )
    }

    const updated = await client.query(
      `UPDATE tool
          SET name = $2,
              "totalQuantity" = $3,
              "availableQuantity" = $4,
              "updatedAt" = ${NOW_UTC}
        WHERE id = $1
        RETURNING *`,
      [
        id,
        name,
        newTotal ?? current.totalQuantity,
        newTotal !== undefined ? newTotal - issued : current.availableQuantity,
      ],
    )
    return updated.rows[0]
  })

  res.json(tool)
}))

router.delete('/api/tools/:id', asyncHandler(async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  const deleted = await one('UPDATE tool SET deleted = true WHERE id = $1 RETURNING id', [id])
  if (!deleted) return res.status(404).json({ error: 'Tool not found' })
  res.json({ ok: true })
}))

export { router as toolsRouter }
