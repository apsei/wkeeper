import { Router } from 'express'
import type { Request, Response } from 'express'
import { NOW_UTC, one, query, tx } from '../db'
import { asyncHandler, badRequest, notFound } from '../errors'
import { requireAdmin } from '../middleware/auth'
import { asBody, isBlank, likePattern, parseId, parseOptionalIntInRange, parseText } from '../lib/validate'
import { normalizePhone } from '../lib/phone'

const router = Router()
const MAX_INT = 2_147_483_647

// Workers may read a minimal list (id + name) for the приход/расход form.
// Admins get the full records including active tool assignments.
router.get('/api/workers', asyncHandler(async (req: Request, res: Response) => {
  if (req.dbUser?.role !== 'admin') {
    const lookup = await query<{ id: number; fullName: string }>(
      'SELECT id, "fullName" FROM worker WHERE deleted = false ORDER BY "fullName", id',
    )
    return res.json(lookup)
  }

  const showDeleted = String(req.query.showDeleted || '') === 'true'
  const search = String(req.query.search || '').trim().slice(0, 200)
  const pattern = search ? likePattern(search) : null
  const workers = await query<{
    id: number
    fullName: string
    phone: string | null
    position: string | null
    deleted: boolean
    createdAt: Date
    assignments: Array<Record<string, unknown>>
  }>(
    `SELECT w.id, w."fullName", w.phone, w.position, w.deleted, w."createdAt"
       FROM worker w
      WHERE ($1::boolean OR w.deleted = false)
        AND ($2::text IS NULL
             OR w."fullName" ILIKE $2
             OR w.phone ILIKE $2
             OR w.position ILIKE $2
             OR EXISTS (
               SELECT 1
                 FROM "ToolAssignment" ta
                 JOIN tool t ON t.id = ta."toolId"
                WHERE ta."workerId" = w.id
                  AND ta."returnedAt" IS NULL
                  AND t.name ILIKE $2
             ))
      ORDER BY w.id`,
    [showDeleted, pattern],
  )
  if (workers.length === 0) return res.json(workers)

  const assignmentRows = await query<{
    id: number
    toolId: number
    workerId: number
    quantity: number
    assignedAt: Date
    returnedAt: Date | null
    name: string
    totalQuantity: number
    availableQuantity: number
    deleted: boolean
    createdAt: Date
    updatedAt: Date
  }>(
    `SELECT ta.id, ta."toolId", ta."workerId", ta.quantity, ta."assignedAt", ta."returnedAt",
            t.name, t."totalQuantity", t."availableQuantity", t.deleted, t."createdAt", t."updatedAt"
       FROM "ToolAssignment" ta
       JOIN tool t ON t.id = ta."toolId"
      WHERE ta."returnedAt" IS NULL AND ta."workerId" = ANY($1::int[])
      ORDER BY ta.id`,
    [workers.map((w) => w.id)],
  )

  const byWorker = new Map<number, Array<Record<string, unknown>>>()
  for (const a of assignmentRows) {
    const list = byWorker.get(a.workerId) ?? []
    list.push({
      id: a.id,
      toolId: a.toolId,
      workerId: a.workerId,
      quantity: a.quantity,
      assignedAt: a.assignedAt,
      returnedAt: a.returnedAt,
      tool: {
        id: a.toolId,
        name: a.name,
        totalQuantity: a.totalQuantity,
        availableQuantity: a.availableQuantity,
        deleted: a.deleted,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
      },
    })
    byWorker.set(a.workerId, list)
  }

  res.json(workers.map((w) => ({ ...w, assignments: byWorker.get(w.id) ?? [] })))
}))

router.post('/api/workers', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const body = asBody(req.body)
  const fullName = parseText(body.fullName, 'Full name', { required: true, max: 200 })!

  const existing = await one<{ id: number }>(
    'SELECT id FROM worker WHERE "fullName" = $1 AND deleted = false LIMIT 1',
    [fullName],
  )
  if (existing) return res.status(400).json({ error: 'Worker with this name already exists' })

  const phone = isBlank(body.phone) ? null : normalizePhone(body.phone)
  const position = isBlank(body.position) ? null : String(body.position).trim()

  const worker = await one(
    `INSERT INTO worker ("fullName", phone, position, deleted, "createdAt")
     VALUES ($1, $2, $3, false, ${NOW_UTC})
     RETURNING *`,
    [fullName, phone, position],
  )
  res.json(worker)
}))

router.delete('/api/workers/:id', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const id = parseId(req.params.id)

  const summary = await tx(async (client) => {
    // Lock the worker row: a concurrent assignTool waits for this transaction and then
    // re-checks deleted = false, so no tool can be issued to a worker being deleted.
    const workerRes = await client.query<{ id: number; deleted: boolean }>(
      'SELECT id, deleted FROM worker WHERE id = $1 FOR UPDATE',
      [id],
    )
    const worker = workerRes.rows[0]
    if (!worker) throw notFound('Worker not found')

    // Tools still issued to the worker go back to the warehouse. Assignment rows are
    // kept with returnedAt set, so the issue/return history stays intact.
    const activeToolsRes = await client.query<{ toolId: number }>(
      `SELECT DISTINCT "toolId" FROM "ToolAssignment"
        WHERE "workerId" = $1 AND "returnedAt" IS NULL
        ORDER BY "toolId"`,
      [id],
    )
    const toolIds = activeToolsRes.rows.map((r) => r.toolId)
    let returnedAssignments = 0
    let returnedQuantity = 0

    if (toolIds.length > 0) {
      // Lock tools in ascending id order (same order as assign/unassign) before locking
      // the assignment rows, so a concurrent return cannot deadlock or double-count.
      for (const toolId of toolIds) {
        await client.query('SELECT id FROM tool WHERE id = $1 FOR UPDATE', [toolId])
      }
      const activeRes = await client.query<{ id: number; toolId: number; quantity: number }>(
        `SELECT id, "toolId", quantity FROM "ToolAssignment"
          WHERE "workerId" = $1 AND "returnedAt" IS NULL
          ORDER BY "toolId", id
          FOR UPDATE`,
        [id],
      )
      const byTool = new Map<number, number>()
      for (const a of activeRes.rows) {
        byTool.set(a.toolId, (byTool.get(a.toolId) ?? 0) + a.quantity)
        returnedAssignments++
        returnedQuantity += a.quantity
      }
      if (activeRes.rows.length > 0) {
        await client.query(
          `UPDATE "ToolAssignment" SET "returnedAt" = ${NOW_UTC}
            WHERE "workerId" = $1 AND "returnedAt" IS NULL`,
          [id],
        )
        for (const toolId of toolIds) {
          const qty = byTool.get(toolId) ?? 0
          if (qty <= 0) continue
          await client.query(
            `UPDATE tool
                SET "availableQuantity" = LEAST("totalQuantity", "availableQuantity" + $2),
                    "updatedAt" = ${NOW_UTC}
              WHERE id = $1`,
            [toolId, qty],
          )
        }
      }
    }

    if (!worker.deleted) {
      await client.query('UPDATE worker SET deleted = true WHERE id = $1', [id])
    }

    return { returnedAssignments, returnedQuantity }
  })

  res.json({ ok: true, ...summary })
}))

router.patch('/api/workers/:id', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  const body = asBody(req.body)

  const existing = await one<{
    id: number
    fullName: string
    phone: string | null
    position: string | null
  }>('SELECT id, "fullName", phone, position FROM worker WHERE id = $1', [id])
  if (!existing) return res.status(404).json({ error: 'worker not found' })

  let fullName = existing.fullName
  if (body.fullName !== undefined) {
    const next = String(body.fullName).trim()
    if (!next) return res.status(400).json({ error: 'Full name is required' })
    if (next.length > 200) return res.status(400).json({ error: 'fullName is too long (max 200)' })
    if (next !== existing.fullName) {
      const dup = await one<{ id: number }>(
        'SELECT id FROM worker WHERE "fullName" = $1 AND deleted = false AND id <> $2 LIMIT 1',
        [next, id],
      )
      if (dup) return res.status(400).json({ error: 'Worker with this name already exists' })
    }
    fullName = next
  }

  let phone = existing.phone
  if (body.phone !== undefined) {
    phone = isBlank(body.phone) ? null : normalizePhone(body.phone)
  }

  let position = existing.position
  if (body.position !== undefined) {
    position = isBlank(body.position) ? null : String(body.position).trim()
  }

  const updated = await one(
    'UPDATE worker SET "fullName" = $2, phone = $3, position = $4 WHERE id = $1 RETURNING *',
    [id, fullName, phone, position],
  )
  res.json(updated)
}))

router.post('/api/workers/:workerId/assignTool/:toolId', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const workerId = parseId(req.params.workerId, 'workerId')
  const toolId = parseId(req.params.toolId, 'toolId')
  const body = asBody(req.body)
  const quantity = parseOptionalIntInRange(body.quantity, 'quantity', 1, MAX_INT) ?? 1

  const assignment = await tx(async (client) => {
    const workerRes = await client.query(
      'SELECT * FROM worker WHERE id = $1 AND deleted = false FOR UPDATE',
      [workerId],
    )
    const worker = workerRes.rows[0]
    if (!worker) throw notFound('Worker not found')

    // Lock the tool row: the availability check and decrement are one atomic step.
    const toolRes = await client.query(
      'SELECT * FROM tool WHERE id = $1 AND deleted = false FOR UPDATE',
      [toolId],
    )
    const tool = toolRes.rows[0]
    if (!tool) throw notFound('Tool not found')

    if (quantity > tool.availableQuantity) {
      throw badRequest(
        `Not enough tools available. Available: ${tool.availableQuantity}, Requested: ${quantity}`,
      )
    }

    const inserted = await client.query(
      `INSERT INTO "ToolAssignment" ("toolId", "workerId", quantity, "assignedAt")
       VALUES ($1, $2, $3, ${NOW_UTC})
       RETURNING *`,
      [toolId, workerId, quantity],
    )
    await client.query(
      `UPDATE tool SET "availableQuantity" = "availableQuantity" - $2, "updatedAt" = ${NOW_UTC} WHERE id = $1`,
      [toolId, quantity],
    )
    return { ...inserted.rows[0], worker }
  })

  res.json(assignment)
}))

router.post('/api/workers/:workerId/unassignTool/:toolId', requireAdmin, asyncHandler(async (req: Request, res: Response) => {
  const workerId = parseId(req.params.workerId, 'workerId')
  const toolId = parseId(req.params.toolId, 'toolId')
  const body = asBody(req.body)
  // 0 / negative / non-integer quantities are rejected; omitted means "return everything".
  const requested = parseOptionalIntInRange(body.quantity, 'quantity', 1, MAX_INT)

  await tx(async (client) => {
    const workerRes = await client.query('SELECT id FROM worker WHERE id = $1', [workerId])
    if (!workerRes.rows[0]) throw notFound('Worker not found')

    const toolRes = await client.query(
      'SELECT id, "totalQuantity", "availableQuantity" FROM tool WHERE id = $1 FOR UPDATE',
      [toolId],
    )
    if (!toolRes.rows[0]) throw notFound('Tool not found')

    const assignmentRes = await client.query(
      `SELECT * FROM "ToolAssignment"
        WHERE "workerId" = $1 AND "toolId" = $2 AND "returnedAt" IS NULL
        ORDER BY id LIMIT 1
        FOR UPDATE`,
      [workerId, toolId],
    )
    const assignment = assignmentRes.rows[0]
    if (!assignment) throw notFound('Tool is not assigned to this worker')

    const qtyToReturn = requested ?? assignment.quantity
    if (qtyToReturn > assignment.quantity) {
      throw badRequest(
        `Cannot return more than assigned. Assigned: ${assignment.quantity}, Requested: ${qtyToReturn}`,
      )
    }

    if (qtyToReturn === assignment.quantity) {
      await client.query(
        `UPDATE "ToolAssignment" SET "returnedAt" = ${NOW_UTC} WHERE id = $1`,
        [assignment.id],
      )
    } else {
      await client.query(
        'UPDATE "ToolAssignment" SET quantity = quantity - $2 WHERE id = $1',
        [assignment.id, qtyToReturn],
      )
    }
    await client.query(
      `UPDATE tool SET "availableQuantity" = "availableQuantity" + $2, "updatedAt" = ${NOW_UTC} WHERE id = $1`,
      [toolId, qtyToReturn],
    )
  })

  res.json({ ok: true })
}))

export { router as workersRouter }
