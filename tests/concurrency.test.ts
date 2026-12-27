import { describe, it, expect, beforeEach } from 'vitest'
import {
  api,
  createProduct,
  createTool,
  createWorkerEntity,
  resetDb,
  seedRoles,
  query,
  type Roles,
} from './helpers'

let roles: Roles
beforeEach(async () => {
  await resetDb()
  roles = await seedRoles()
})

const auth = (t?: string) => (t ? { Authorization: `Bearer ${t}` } : {})
const admin = () => auth(roles.adminToken)
const ROUNDS = 20
const PARALLEL = 10

async function ledger(productId: number): Promise<number> {
  const rows = await query<{ total: string }>(
    'SELECT COALESCE(SUM(delta), 0)::bigint AS total FROM "TransactionItem" WHERE "productId" = $1',
    [productId],
  )
  return Number(rows[0].total)
}

describe('concurrency', () => {
  it('product "out" race: exactly 1 success and 9 rejections EVERY round, quantity stays 0', async () => {
    for (let round = 1; round <= ROUNDS; round++) {
      await resetDb()
      const r = await seedRoles()
      const p = await createProduct()
      await api().post(`/api/products/${p.id}/adjust`).set(auth(r.adminToken)).send({ type: 'in', delta: 1 })

      const results = await Promise.all(
        Array.from({ length: PARALLEL }, () =>
          api().post(`/api/products/${p.id}/adjust`).set(auth(r.adminToken)).send({ type: 'out', delta: 1 }),
        ),
      )
      const ok = results.filter((x) => x.status === 200).length
      const rejected = results.filter((x) => x.status === 400).length
      expect({ round, ok }).toEqual({ round, ok: 1 })
      expect({ round, rejected }).toEqual({ round, rejected: PARALLEL - 1 })
      const product = await query<{ quantity: number }>('SELECT quantity FROM product WHERE id = $1', [p.id])
      expect({ round, qty: product[0].quantity }).toEqual({ round, qty: 0 })
      expect(await ledger(p.id)).toBe(0)
    }
  })

  it('tool assign race (H6): exactly 1 success + 9 rejections EVERY round, availableQuantity stays 0', async () => {
    for (let round = 1; round <= ROUNDS; round++) {
      await resetDb()
      const r = await seedRoles()
      const w = await createWorkerEntity()
      const t = await createTool({ totalQuantity: 1 })

      const results = await Promise.all(
        Array.from({ length: PARALLEL }, () =>
          api().post(`/api/workers/${w.id}/assignTool/${t.id}`).set(auth(r.adminToken)).send({ quantity: 1 }),
        ),
      )
      const ok = results.filter((x) => x.status === 200).length
      const rejected = results.filter((x) => x.status === 400).length
      const tool = await query<{ availableQuantity: number }>('SELECT "availableQuantity" FROM tool WHERE id = $1', [t.id])
      const assignments = await query('SELECT id FROM "ToolAssignment" WHERE "toolId" = $1 AND "returnedAt" IS NULL', [t.id])
      expect({ round, ok, rejected }).toEqual({ round, ok: 1, rejected: PARALLEL - 1 })
      expect({ round, available: tool[0].availableQuantity, assignments: assignments.length }).toEqual({
        round,
        available: 0,
        assignments: 1,
      })
    }
  })

  it('tool unassign race: never returns more than was issued', async () => {
    const w = await createWorkerEntity()
    const t = await createTool({ totalQuantity: 5 })
    const assigned = await api().post(`/api/workers/${w.id}/assignTool/${t.id}`).set(admin()).send({ quantity: 5 })
    expect(assigned.status).toBe(200)

    const results = await Promise.all(
      Array.from({ length: PARALLEL }, () =>
        api().post(`/api/workers/${w.id}/unassignTool/${t.id}`).set(admin()).send({ quantity: 1 }),
      ),
    )
    const ok = results.filter((x) => x.status === 200).length
    expect(ok).toBe(5)

    const tool = await query<{ availableQuantity: number; totalQuantity: number }>(
      'SELECT "availableQuantity", "totalQuantity" FROM tool WHERE id = $1',
      [t.id],
    )
    const active = await query('SELECT id FROM "ToolAssignment" WHERE "toolId" = $1 AND "returnedAt" IS NULL', [t.id])
    expect(tool[0]).toEqual({ availableQuantity: 5, totalQuantity: 5 })
    expect(active).toHaveLength(0)
  })

  it('tool totalQuantity update race cannot invalidate issued quantities', async () => {
    const w = await createWorkerEntity()
    const t = await createTool({ totalQuantity: 5 })

    // Assign 3 units and shrink total to 3 in parallel; the final state must satisfy
    // issued <= total and available == total - issued.
    const [assignRes, patchRes] = await Promise.all([
      api().post(`/api/workers/${w.id}/assignTool/${t.id}`).set(admin()).send({ quantity: 3 }),
      api().patch(`/api/tools/${t.id}`).set(admin()).send({ name: 'tool-x', totalQuantity: 2 }),
    ])
    const tool = await query<{ availableQuantity: number; totalQuantity: number }>(
      'SELECT "availableQuantity", "totalQuantity" FROM tool WHERE id = $1',
      [t.id],
    )
    const issuedRows = await query<{ issued: string }>(
      'SELECT COALESCE(SUM(quantity), 0)::bigint AS issued FROM "ToolAssignment" WHERE "toolId" = $1 AND "returnedAt" IS NULL',
      [t.id],
    )
    const issued = Number(issuedRows[0].issued)
    expect(tool[0].totalQuantity).toBeGreaterThanOrEqual(issued)
    expect(tool[0].availableQuantity).toBe(tool[0].totalQuantity - issued)
    // Whichever transaction wins the tool lock, the other one is rejected cleanly.
    expect([assignRes.status, patchRes.status].sort()).toEqual([200, 400])
  })

  it('worker delete race: a tool issued concurrently is returned and never stays on an archived worker', async () => {
    for (let round = 1; round <= ROUNDS; round++) {
      await resetDb()
      const r = await seedRoles()
      const w = await createWorkerEntity()
      const t = await createTool({ totalQuantity: 1 })

      const [delRes, assignRes] = await Promise.all([
        api().delete(`/api/workers/${w.id}`).set(auth(r.adminToken)),
        api().post(`/api/workers/${w.id}/assignTool/${t.id}`).set(auth(r.adminToken)).send({ quantity: 1 }),
      ])
      expect(delRes.status, `round ${round}`).toBe(200)
      expect([200, 404], `round ${round}`).toContain(assignRes.status)

      const worker = await query<{ deleted: boolean }>('SELECT deleted FROM worker WHERE id = $1', [w.id])
      const tool = await query<{ totalQuantity: number; availableQuantity: number }>(
        'SELECT "totalQuantity", "availableQuantity" FROM tool WHERE id = $1',
        [t.id],
      )
      const active = await query(
        `SELECT ta.id FROM "ToolAssignment" ta JOIN worker w ON w.id = ta."workerId"
          WHERE w.deleted = true AND ta."returnedAt" IS NULL`,
      )
      expect({ round, deleted: worker[0].deleted, available: tool[0].availableQuantity, total: tool[0].totalQuantity, active: active.length })
        .toEqual({ round, deleted: true, available: 1, total: 1, active: 0 })

      // When the assignment won the race, it is kept in history as already returned.
      if (assignRes.status === 200) {
        const all = await query<{ returnedAt: Date | null }>('SELECT "returnedAt" FROM "ToolAssignment" WHERE "toolId" = $1', [t.id])
        expect(all).toHaveLength(1)
        expect(all[0].returnedAt).not.toBeNull()
        expect(delRes.body).toEqual({ ok: true, returnedAssignments: 1, returnedQuantity: 1 })
      } else {
        expect(delRes.body).toEqual({ ok: true, returnedAssignments: 0, returnedQuantity: 0 })
        expect(await query('SELECT id FROM "ToolAssignment"')).toHaveLength(0)
      }
    }
  })

  it('duplicate product creation race: exactly one product is created', async () => {
    const name = 'race-product'
    const results = await Promise.all(
      Array.from({ length: PARALLEL }, () =>
        api().post('/api/products').set(admin()).send({ name, unit: 'шт', quantity: 0 }),
      ),
    )
    const ok = results.filter((x) => x.status === 200).length
    expect(ok).toBe(1)
    expect(results.filter((x) => x.status === 409 || x.status === 400).length).toBe(PARALLEL - 1)
    const rows = await query('SELECT id FROM product WHERE "nameNormalized" = $1', [name])
    expect(rows).toHaveLength(1)
  })
})
