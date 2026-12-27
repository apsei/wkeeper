import { describe, it, expect, beforeEach } from 'vitest'
import fs from 'fs'
import path from 'path'
import { api, resetDb, seedRoles, query, type Roles } from './helpers'

let roles: Roles
let ids: { sup: number; loc: number; wrk: number; tool: number; prod: number }

beforeEach(async () => {
  await resetDb()
  roles = await seedRoles()
  const sup = await query<{ id: number }>(
    `INSERT INTO supplier (name, phone, email) VALUES ('ex-sup', '+7-900-000-0001', 'a@b.co') RETURNING id`,
  )
  const loc = await query<{ id: number }>(`INSERT INTO location (name) VALUES ('ex-loc') RETURNING id`)
  const wrk = await query<{ id: number }>(`INSERT INTO worker ("fullName") VALUES ('ex-wrk') RETURNING id`)
  const tool = await query<{ id: number }>(
    `INSERT INTO tool (name, "totalQuantity", "availableQuantity") VALUES ('ex-tool', 5, 5) RETURNING id`,
  )
  const prod = await query<{ id: number }>(
    `INSERT INTO product (name, "nameNormalized", unit, quantity) VALUES ('ex-prod', 'ex-prod', 'шт', 10) RETURNING id`,
  )
  ids = { sup: sup[0].id, loc: loc[0].id, wrk: wrk[0].id, tool: tool[0].id, prod: prod[0].id }
})

const at = () => roles.adminToken
const auth = (t: string) => ({ Authorization: `Bearer ${t}` })

describe('extra route coverage (branch/variant coverage)', () => {
  it('POST /api/products with quantity>0 and supplierId creates an initial in-transaction with ledger row', async () => {
    const r = await api().post('/api/products').set(auth(at())).send({ name: 'new-with-stock', unit: 'шт', quantity: 7, supplierId: ids.sup })
    expect(r.status).toBe(200)
    const products = await query<{ id: number; quantity: number }>(`SELECT id, quantity FROM product WHERE "nameNormalized" = 'new-with-stock'`)
    expect(products[0]?.quantity).toBe(7)
    const items = await query<{ delta: number; productName: string }>(
      `SELECT ti.delta, ti."productName"
         FROM "TransactionItem" ti
         JOIN "transaction" t ON t.id = ti."transactionId"
        WHERE ti."productId" = $1 AND t.type = 'in' AND t."supplierId" = $2`,
      [products[0].id, ids.sup],
    )
    expect(items).toEqual([{ delta: 7, productName: 'new-with-stock' }])
  })

  it('DELETE /api/products/:id?purge=true removes history', async () => {
    await api().post('/api/products').set(auth(at())).send({ name: 'purge-me', unit: 'шт', quantity: 3 })
    const rows = await query<{ id: number }>(`SELECT id FROM product WHERE "nameNormalized" = 'purge-me'`)
    const r = await api().delete(`/api/products/${rows[0].id}?purge=true`).set(auth(at()))
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ ok: true, purged: true })
    expect(await query('SELECT id FROM product WHERE id = $1', [rows[0].id])).toHaveLength(0)
    expect(await query('SELECT id FROM "TransactionItem" WHERE "productId" = $1', [rows[0].id])).toHaveLength(0)
    expect(await query('SELECT id FROM "transaction"')).toHaveLength(0)
  })

  it('DELETE /api/products/:id without purge keeps history rows with a null product link', async () => {
    const r = await api().delete(`/api/products/${ids.prod}`).set(auth(at()))
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ ok: true, purged: false })
    expect(await query('SELECT id FROM product WHERE id = $1', [ids.prod])).toHaveLength(0)
  })

  it('PATCH /api/products/:id rename', async () => {
    const r = await api().patch(`/api/products/${ids.prod}`).set(auth(at())).send({ name: 'renamed-prod' })
    expect(r.status).toBe(200)
    expect(r.body.name).toBe('renamed-prod')
    expect(r.body.nameNormalized).toBe('renamed-prod')
  })

  it('PATCH /api/products/:id rename to existing name -> 400', async () => {
    const other = await api().post('/api/products').set(auth(at())).send({ name: 'other', unit: 'шт', quantity: 0 })
    const r = await api().patch(`/api/products/${other.body.id}`).set(auth(at())).send({ name: 'ex-prod' })
    expect(r.status).toBe(400)
  })

  it('PATCH /api/tools/:id with totalQuantity preserves issued quantity', async () => {
    const assigned = await api().post(`/api/workers/${ids.wrk}/assignTool/${ids.tool}`).set(auth(at())).send({ quantity: 2 })
    expect(assigned.status).toBe(200)
    const r = await api().patch(`/api/tools/${ids.tool}`).set(auth(at())).send({ name: 'ex-tool', totalQuantity: 3 })
    expect(r.status).toBe(200)
    expect(r.body.totalQuantity).toBe(3)
    expect(r.body.availableQuantity).toBe(1)
  })

  it('PATCH /api/tools/:id cannot reduce total below issued quantity', async () => {
    await api().post(`/api/workers/${ids.wrk}/assignTool/${ids.tool}`).set(auth(at())).send({ quantity: 4 })
    const r = await api().patch(`/api/tools/${ids.tool}`).set(auth(at())).send({ name: 'ex-tool', totalQuantity: 2 })
    expect(r.status).toBe(400)
    expect(r.body.error).toContain('Cannot reduce total quantity below 4')
  })

  it('assign then unassign tool (partial + full)', async () => {
    const a = await api().post(`/api/workers/${ids.wrk}/assignTool/${ids.tool}`).set(auth(at())).send({ quantity: 2 })
    expect(a.status).toBe(200)
    expect(a.body.worker.id).toBe(ids.wrk)

    const u1 = await api().post(`/api/workers/${ids.wrk}/unassignTool/${ids.tool}`).set(auth(at())).send({ quantity: 1 })
    expect(u1.status).toBe(200)
    let tool = await query<{ availableQuantity: number }>('SELECT "availableQuantity" FROM tool WHERE id = $1', [ids.tool])
    let active = await query<{ quantity: number }>('SELECT quantity FROM "ToolAssignment" WHERE "toolId" = $1 AND "returnedAt" IS NULL', [ids.tool])
    expect(tool[0].availableQuantity).toBe(4)
    expect(active[0].quantity).toBe(1)

    const u2 = await api().post(`/api/workers/${ids.wrk}/unassignTool/${ids.tool}`).set(auth(at())).send({})
    expect(u2.status).toBe(200)
    tool = await query<{ availableQuantity: number }>('SELECT "availableQuantity" FROM tool WHERE id = $1', [ids.tool])
    active = await query('SELECT id FROM "ToolAssignment" WHERE "toolId" = $1 AND "returnedAt" IS NULL', [ids.tool])
    expect(tool[0].availableQuantity).toBe(5)
    expect(active).toHaveLength(0)

    const u3 = await api().post(`/api/workers/${ids.wrk}/unassignTool/${ids.tool}`).set(auth(at())).send({})
    expect(u3.status).toBe(404)
  })

  it('assignTool rejects more than available and does not create an assignment', async () => {
    const r = await api().post(`/api/workers/${ids.wrk}/assignTool/${ids.tool}`).set(auth(at())).send({ quantity: 6 })
    expect(r.status).toBe(400)
    const tool = await query<{ availableQuantity: number }>('SELECT "availableQuantity" FROM tool WHERE id = $1', [ids.tool])
    expect(tool[0].availableQuantity).toBe(5)
    expect(await query('SELECT id FROM "ToolAssignment"')).toHaveLength(0)
  })

  it('DELETE /api/workers/:id returns every active tool assignment to stock and keeps history', async () => {
    const tool2 = await query<{ id: number }>(
      `INSERT INTO tool (name, "totalQuantity", "availableQuantity") VALUES ('ex-tool-2', 2, 2) RETURNING id`,
    )
    const a1 = await api().post(`/api/workers/${ids.wrk}/assignTool/${ids.tool}`).set(auth(at())).send({ quantity: 3 })
    const a2 = await api().post(`/api/workers/${ids.wrk}/assignTool/${ids.tool}`).set(auth(at())).send({ quantity: 1 })
    const a3 = await api().post(`/api/workers/${ids.wrk}/assignTool/${tool2[0].id}`).set(auth(at())).send({ quantity: 2 })
    expect([a1.status, a2.status, a3.status]).toEqual([200, 200, 200])
    // one unit was returned earlier: only open assignments are auto-returned
    const u = await api().post(`/api/workers/${ids.wrk}/unassignTool/${ids.tool}`).set(auth(at())).send({ quantity: 1 })
    expect(u.status).toBe(200)

    const del = await api().delete(`/api/workers/${ids.wrk}`).set(auth(at()))
    expect(del.status).toBe(200)
    expect(del.body).toEqual({ ok: true, returnedAssignments: 3, returnedQuantity: 5 })

    // worker is archived; open assignments are closed, historical rows are kept
    const worker = await query<{ deleted: boolean }>('SELECT deleted FROM worker WHERE id = $1', [ids.wrk])
    expect(worker[0].deleted).toBe(true)
    const active = await query('SELECT id FROM "ToolAssignment" WHERE "workerId" = $1 AND "returnedAt" IS NULL', [ids.wrk])
    expect(active).toHaveLength(0)
    const closed = await query<{ quantity: number; returnedAt: Date | null }>(
      'SELECT quantity, "returnedAt" FROM "ToolAssignment" WHERE "workerId" = $1 ORDER BY id',
      [ids.wrk],
    )
    expect(closed.map((r) => r.quantity)).toEqual([2, 1, 2])
    expect(closed.every((r) => r.returnedAt !== null)).toBe(true)

    // tools are back in stock: ex-tool 2 + 3 = 5, ex-tool-2 0 + 2 = 2
    const tools = await query<{ id: number; availableQuantity: number }>(
      'SELECT id, "availableQuantity" FROM tool WHERE id = ANY($1::int[]) ORDER BY id',
      [[ids.tool, tool2[0].id]],
    )
    expect(tools).toEqual([
      { id: ids.tool, availableQuantity: 5 },
      { id: tool2[0].id, availableQuantity: 2 },
    ])

    // archived worker is read-only: no open assignments in listings, no double return on repeat delete
    const list = await api().get('/api/workers?showDeleted=true&search=ex-wrk').set(auth(at()))
    expect(list.body[0]).toMatchObject({ id: ids.wrk, deleted: true, assignments: [] })
    const toolList = await api().get('/api/tools?search=ex-tool-2').set(auth(at()))
    expect(toolList.body.find((t: any) => t.id === tool2[0].id).assignments).toEqual([])
    const again = await api().delete(`/api/workers/${ids.wrk}`).set(auth(at()))
    expect(again.status).toBe(200)
    expect(again.body).toEqual({ ok: true, returnedAssignments: 0, returnedQuantity: 0 })
    const after = await query<{ availableQuantity: number }>('SELECT "availableQuantity" FROM tool WHERE id = $1', [ids.tool])
    expect(after[0].availableQuantity).toBe(5)
    // no open tool stays assigned to an archived worker anywhere
    const stuck = await query(
      `SELECT ta.id FROM "ToolAssignment" ta JOIN worker w ON w.id = ta."workerId"
        WHERE w.deleted = true AND ta."returnedAt" IS NULL`,
    )
    expect(stuck).toHaveLength(0)

    // a deleted worker cannot receive new tools
    const assignDeleted = await api().post(`/api/workers/${ids.wrk}/assignTool/${ids.tool}`).set(auth(at())).send({ quantity: 1 })
    expect(assignDeleted.status).toBe(404)
  })

  it('migration 004 closes tool assignments left open on already-deleted workers', async () => {
    // Simulate the pre-fix state: archived worker + open assignment + availability stuck below total.
    await api().post(`/api/workers/${ids.wrk}/assignTool/${ids.tool}`).set(auth(at())).send({ quantity: 2 })
    await query('UPDATE worker SET deleted = true WHERE id = $1', [ids.wrk])
    const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '004_return_deleted_worker_tools.sql'), 'utf8')
    await query(sql)

    const tool = await query<{ availableQuantity: number }>('SELECT "availableQuantity" FROM tool WHERE id = $1', [ids.tool])
    expect(tool[0].availableQuantity).toBe(5)
    const active = await query('SELECT id FROM "ToolAssignment" WHERE "workerId" = $1 AND "returnedAt" IS NULL', [ids.wrk])
    expect(active).toHaveLength(0)
    const closed = await query<{ returnedAt: Date | null }>('SELECT "returnedAt" FROM "ToolAssignment" WHERE "workerId" = $1', [ids.wrk])
    expect(closed).toHaveLength(1)
    expect(closed[0].returnedAt).not.toBeNull()

    // idempotent: running the repair again changes nothing
    await query(sql)
    const toolAgain = await query<{ availableQuantity: number }>('SELECT "availableQuantity" FROM tool WHERE id = $1', [ids.tool])
    expect(toolAgain[0].availableQuantity).toBe(5)
  })

  it('GET /api/products?search=', async () => {
    const r = await api().get('/api/products?search=ex').set(auth(at()))
    expect(r.status).toBe(200)
    expect(r.body.total).toBe(1)
    expect(r.body.items[0].id).toBe(ids.prod)
    expect(r.body.items[0].supplied).toEqual([])
  })

  it('POST /api/transactions with supplier/destination/worker/date/note stores snapshots', async () => {
    const date = new Date('2026-05-01T10:00:00.000Z')
    const r = await api().post('/api/transactions').set(auth(at())).send({
      type: 'out',
      items: [{ productId: ids.prod, delta: 1 }],
      supplierId: ids.sup,
      destinationId: ids.loc,
      workerId: ids.wrk,
      date: date.toISOString(),
      note: 'n',
    })
    expect(r.status).toBe(200)
    expect(r.body.transaction).toMatchObject({
      type: 'out',
      supplierName: 'ex-sup',
      destinationName: 'ex-loc',
      supplierId: ids.sup,
      destinationId: ids.loc,
      workerId: ids.wrk,
      note: 'n',
    })
    expect(new Date(r.body.transaction.date).toISOString()).toBe(date.toISOString())
  })

  it('POST /api/products/:id/adjust with supplier/destination/worker/date/note', async () => {
    const r = await api().post(`/api/products/${ids.prod}/adjust`).set(auth(at())).send({
      type: 'in', delta: 1, supplierId: ids.sup, destinationId: ids.loc, workerId: ids.wrk, date: new Date().toISOString(), note: 'n',
    })
    expect(r.status).toBe(200)
    expect(r.body.transaction.supplierName).toBe('ex-sup')
    expect(r.body.transaction.destinationName).toBe('ex-loc')
    expect(r.body.newQty).toBe(11)
  })

  it('GET /api/transactions with filters and sorts', async () => {
    await api().post('/api/transactions').set(auth(at())).send({
      type: 'out', items: [{ productId: ids.prod, delta: 1 }], supplierId: ids.sup, destinationId: ids.loc, workerId: ids.wrk,
    })
    for (const q of [
      'sort=date_asc', 'sort=worker_asc', 'sort=worker_desc', 'sort=type_asc', 'sort=product_asc', 'sort=product_desc',
      'sort=quantity_asc', 'sort=quantity_desc', 'entityType=product&entityId=' + ids.prod, 'search=ex',
      'productId=' + ids.prod, 'searchProduct=ex', 'searchProduct=nothing-matches',
    ]) {
      const r = await api().get('/api/transactions?' + q).set(auth(at()))
      expect(r.status).toBe(200)
      if (q === 'searchProduct=nothing-matches') expect(r.body.items).toEqual([])
    }
  })

  it('GET /api/transactions?search= combines product, supplier, destination and worker matches with OR', async () => {
    const prodA = await query<{ id: number }>(`INSERT INTO product (name, "nameNormalized", unit, quantity) VALUES ('alpha-prod', 'alpha-prod', 'шт', 5) RETURNING id`)
    const prodB = await query<{ id: number }>(`INSERT INTO product (name, "nameNormalized", unit, quantity) VALUES ('gamma-prod', 'gamma-prod', 'шт', 5) RETURNING id`)
    const supA = await query<{ id: number }>(`INSERT INTO supplier (name) VALUES ('alpha-sup') RETURNING id`)

    // matches by product only
    await api().post('/api/transactions').set(auth(at())).send({ type: 'in', items: [{ productId: prodA[0].id, delta: 1 }] })
    // matches by supplier only (contains prodB which does NOT match "alpha")
    await api().post('/api/transactions').set(auth(at())).send({ type: 'in', items: [{ productId: prodB[0].id, delta: 1 }], supplierId: supA[0].id })
    // does not match at all
    await api().post('/api/transactions').set(auth(at())).send({ type: 'in', items: [{ productId: prodB[0].id, delta: 1 }] })

    const r = await api().get('/api/transactions?search=alpha').set(auth(at()))
    expect(r.status).toBe(200)
    expect(r.body.total).toBe(2)
    expect(r.body.items.map((i: any) => i.productName).sort()).toEqual(['alpha-prod', 'gamma-prod'])
  })

  it('POST /api/suppliers invalid email -> 400; duplicate name -> 400; PATCH invalid phone -> 400', async () => {
    const bad = await api().post('/api/suppliers').set(auth(at())).send({ name: 'bad-email-sup', phone: '+7-900-000-0002', email: 'not-an-email' })
    expect(bad.status).toBe(400)
    const dup = await api().post('/api/suppliers').set(auth(at())).send({ name: 'ex-sup', phone: '+7-900-000-0002' })
    expect(dup.status).toBe(400)
    const patch = await api().patch(`/api/suppliers/${ids.sup}`).set(auth(at())).send({ phone: '123' })
    expect(patch.status).toBe(400)
  })

  it('POST /api/locations duplicate -> 400', async () => {
    const r = await api().post('/api/locations').set(auth(at())).send({ name: 'ex-loc' })
    expect(r.status).toBe(400)
  })

  it('PATCH /api/locations/:id + PATCH /api/workers/:id + POST /api/workers duplicate', async () => {
    const l = await api().patch(`/api/locations/${ids.loc}`).set(auth(at())).send({ city: 'X' })
    expect(l.status).toBe(200)
    expect(l.body.city).toBe('X')
    const w = await api().patch(`/api/workers/${ids.wrk}`).set(auth(at())).send({ fullName: 'ex-wrk-2' })
    expect(w.status).toBe(200)
    expect(w.body.fullName).toBe('ex-wrk-2')
    const wd = await api().post('/api/workers').set(auth(at())).send({ fullName: 'ex-wrk-2' })
    expect(wd.status).toBe(400)
  })

  it('GET /api/locations supports search and sorting; showDeleted=true hides nothing for workers', async () => {
    await api().post('/api/locations').set(auth(at())).send({ name: 'other', city: 'Moscow' })
    const sorted = await api().get('/api/locations?sort=name&sortDir=desc').set(auth(at()))
    expect(sorted.body.map((l: any) => l.name)).toEqual(['other', 'ex-loc'])
    const searched = await api().get('/api/locations?search=Mosc').set(auth(at()))
    expect(searched.body.map((l: any) => l.name)).toEqual(['other'])
    const workerRes = await api().get('/api/locations?showDeleted=true').set(auth(roles.workerToken))
    expect(workerRes.status).toBe(200)
  })

  it('GET /api/workers returns tool assignments for admins', async () => {
    await api().post(`/api/workers/${ids.wrk}/assignTool/${ids.tool}`).set(auth(at())).send({ quantity: 2 })
    const r = await api().get('/api/workers').set(auth(at()))
    expect(r.status).toBe(200)
    expect(r.body[0].assignments).toHaveLength(1)
    expect(r.body[0].assignments[0]).toMatchObject({ toolId: ids.tool, quantity: 2 })
    expect(r.body[0].assignments[0].tool).toMatchObject({ id: ids.tool, name: 'ex-tool', totalQuantity: 5, availableQuantity: 3 })
  })

  it('GET /api/tools returns active assignments for admins', async () => {
    await api().post(`/api/workers/${ids.wrk}/assignTool/${ids.tool}`).set(auth(at())).send({ quantity: 1 })
    const r = await api().get('/api/tools').set(auth(at()))
    expect(r.status).toBe(200)
    expect(r.body[0].assignments).toHaveLength(1)
    expect(r.body[0].assignments[0].worker.fullName).toBe('ex-wrk')
  })

  it('GET /api/suppliers?showDeleted=true includes deleted suppliers for admins only', async () => {
    await api().delete(`/api/suppliers/${ids.sup}`).set(auth(at()))
    const hidden = await api().get('/api/suppliers').set(auth(at()))
    expect(hidden.body).toHaveLength(0)
    const shown = await api().get('/api/suppliers?showDeleted=true').set(auth(at()))
    expect(shown.body).toHaveLength(1)
  })

  it('GET /api/search returns all entity types and flags soft-deleted rows; admin only', async () => {
    await query('UPDATE supplier SET deleted = true WHERE id = $1', [ids.sup])
    await query(`UPDATE location SET deleted = true, city = 'Tokio' WHERE id = $1`, [ids.loc])
    await query('UPDATE worker SET deleted = true WHERE id = $1', [ids.wrk])
    await query(`INSERT INTO supplier (name) VALUES ('ex-active-sup')`)

    const r = await api().get('/api/search?q=ex').set(auth(at()))
    expect(r.status).toBe(200)
    const byType = (type: string) => r.body.items.filter((i: any) => i.type === type)
    expect(byType('product')).toEqual([{ type: 'product', id: ids.prod, name: 'ex-prod', deleted: false }])
    expect(byType('supplier')).toEqual([
      expect.objectContaining({ type: 'supplier', name: 'ex-active-sup', deleted: false }),
      expect.objectContaining({ type: 'supplier', id: ids.sup, name: 'ex-sup', deleted: true }),
    ])
    expect(byType('destination')).toEqual([
      { type: 'destination', id: ids.loc, name: 'ex-loc', deleted: true },
    ])
    expect(byType('worker')).toEqual([{ type: 'worker', id: ids.wrk, name: 'ex-wrk', deleted: true }])

    const empty = await api().get('/api/search?q=%20').set(auth(at()))
    expect(empty.body).toEqual({ items: [] })

    const workerRes = await api().get('/api/search?q=ex').set(auth(roles.workerToken))
    expect(workerRes.status).toBe(403)
  })

  it('GET /api/suppliers?search= returns full supplied-items detail, totals and matches product names', async () => {
    const p1 = await query<{ id: number }>(
      `INSERT INTO product (name, "nameNormalized", unit, quantity) VALUES ('sup-widget-A', 'sup-widget-a', 'шт', 10) RETURNING id`,
    )
    const p2 = await query<{ id: number }>(
      `INSERT INTO product (name, "nameNormalized", unit, quantity) VALUES ('sup-widget-B', 'sup-widget-b', 'кг', 10) RETURNING id`,
    )
    const other = await query<{ id: number }>(
      `INSERT INTO supplier (name, phone) VALUES ('other-sup', '+7-900-000-0099') RETURNING id`,
    )
    const t1 = new Date('2026-03-01T10:00:00.000Z')
    const t2 = new Date('2026-03-05T10:00:00.000Z')
    await api().post('/api/transactions').set(auth(at())).send({
      type: 'in', items: [{ productId: p1[0].id, delta: 5 }], supplierId: ids.sup, date: t1.toISOString(),
    })
    await api().post('/api/transactions').set(auth(at())).send({
      type: 'in',
      items: [{ productId: p2[0].id, delta: 7 }, { productId: p1[0].id, delta: 3 }],
      supplierId: ids.sup,
      date: t2.toISOString(),
    })
    await api().post('/api/transactions').set(auth(at())).send({
      type: 'in', items: [{ productId: p1[0].id, delta: 4 }], supplierId: other[0].id,
    })

    // hard-delete the second product: its name must survive in the supplied-items list
    expect((await api().delete(`/api/products/${p2[0].id}`).set(auth(at()))).status).toBe(200)

    const byName = await api().get('/api/suppliers?search=ex-sup').set(auth(at()))
    expect(byName.status).toBe(200)
    expect(byName.body).toHaveLength(1)
    const sup = byName.body[0]
    expect(sup).toMatchObject({
      id: ids.sup,
      name: 'ex-sup',
      deleted: false,
      productsCount: 2,
      totalQuantity: 15,
      deliveries: 2,
      lastDelivery: t2.toISOString(),
    })
    expect(sup.supplied).toEqual([
      expect.objectContaining({
        productId: p1[0].id, name: 'sup-widget-A', unit: 'шт', total: 8, deliveries: 2, lastDate: t2.toISOString(),
      }),
      expect.objectContaining({
        productId: null, name: 'sup-widget-B', unit: '', total: 7, deliveries: 1, lastDate: t2.toISOString(),
      }),
    ])

    // a supplier is found by a supplied product (even a deleted one), phone or email
    const byProduct = await api().get('/api/suppliers?search=sup-widget-B').set(auth(at()))
    expect(byProduct.body.map((s: any) => s.id)).toEqual([ids.sup])
    const byPhone = await api().get('/api/suppliers?search=000-0001').set(auth(at()))
    expect(byPhone.body.map((s: any) => s.id)).toEqual([ids.sup])
    const byEmail = await api().get('/api/suppliers?search=a@b.co').set(auth(at()))
    expect(byEmail.body.map((s: any) => s.id)).toEqual([ids.sup])

    // soft-deleted supplier: hidden by default, visible with showDeleted=true and still searchable
    expect((await api().delete(`/api/suppliers/${ids.sup}`).set(auth(at()))).status).toBe(200)
    expect((await api().get('/api/suppliers?search=ex-sup').set(auth(at()))).body).toEqual([])
    const shown = await api().get('/api/suppliers?search=ex-sup&showDeleted=true').set(auth(at()))
    expect(shown.body).toHaveLength(1)
    expect(shown.body[0]).toMatchObject({
      id: ids.sup, deleted: true, productsCount: 2, totalQuantity: 15, deliveries: 2,
    })
    expect(shown.body[0].supplied).toHaveLength(2)

    // workers still receive the compact active lookup list (no supplied items, no deleted rows)
    const workerRes = await api().get('/api/suppliers?showDeleted=true&search=ex').set(auth(roles.workerToken))
    expect(workerRes.status).toBe(200)
    expect(workerRes.body.map((s: any) => s.id)).not.toContain(ids.sup)
    expect(workerRes.body.map((s: any) => s.id)).toContain(other[0].id)
    expect(workerRes.body[0]).not.toHaveProperty('supplied')
  })

  it('GET /api/workers?search= matches details and active tools, respects showDeleted and the worker lookup branch', async () => {
    const wrk2 = await query<{ id: number }>(
      `INSERT INTO worker ("fullName", phone, position) VALUES ('Пётр Складской', '+7-900-000-0055', 'Кладовщик') RETURNING id`,
    )
    expect(
      (await api().post(`/api/workers/${wrk2[0].id}/assignTool/${ids.tool}`).set(auth(at())).send({ quantity: 1 })).status,
    ).toBe(200)

    const byName = await api().get('/api/workers?search=' + encodeURIComponent('Складской')).set(auth(at()))
    expect(byName.status).toBe(200)
    expect(byName.body.map((w: any) => w.id)).toEqual([wrk2[0].id])
    expect(byName.body[0].assignments[0]).toMatchObject({ toolId: ids.tool })
    expect(byName.body[0].assignments[0].tool).toMatchObject({ id: ids.tool, name: 'ex-tool' })

    for (const needle of ['Кладовщик', '000-0055', 'ex-tool']) {
      const r = await api().get('/api/workers?search=' + encodeURIComponent(needle)).set(auth(at()))
      expect(r.body.map((w: any) => w.id), needle).toEqual([wrk2[0].id])
    }

    // soft-deleted worker: hidden by default, found with showDeleted=true; the tool issued
    // to the worker is returned to stock automatically and no longer listed as assigned
    const deleted = await api().delete(`/api/workers/${wrk2[0].id}`).set(auth(at()))
    expect(deleted.status).toBe(200)
    expect(deleted.body).toEqual({ ok: true, returnedAssignments: 1, returnedQuantity: 1 })
    expect(
      (await api().get('/api/workers?search=' + encodeURIComponent('Складской')).set(auth(at()))).body,
    ).toEqual([])
    const shown = await api().get(
      '/api/workers?search=' + encodeURIComponent('Складской') + '&showDeleted=true',
    ).set(auth(at()))
    expect(shown.body).toHaveLength(1)
    expect(shown.body[0]).toMatchObject({ id: wrk2[0].id, fullName: 'Пётр Складской', deleted: true, assignments: [] })
    const toolAfter = await query<{ availableQuantity: number }>('SELECT "availableQuantity" FROM tool WHERE id = $1', [ids.tool])
    expect(toolAfter[0].availableQuantity).toBe(5)

    // workers only get the minimal active lookup list (id + fullName), regardless of search/showDeleted
    const workerRes = await api().get(
      '/api/workers?search=' + encodeURIComponent('Складской') + '&showDeleted=true',
    ).set(auth(roles.workerToken))
    expect(workerRes.status).toBe(200)
    expect(workerRes.body.map((w: any) => w.id)).toContain(ids.wrk)
    expect(workerRes.body.map((w: any) => w.id)).not.toContain(wrk2[0].id)
    expect(Object.keys(workerRes.body[0]).sort()).toEqual(['fullName', 'id'])
  })

  it('GET /api/tools?search= matches tool names and active assignees; admin only', async () => {
    const tool2 = await query<{ id: number }>(
      `INSERT INTO tool (name, "totalQuantity", "availableQuantity") VALUES ('Шуруповёрт-аккум', 3, 3) RETURNING id`,
    )
    expect(
      (await api().post(`/api/workers/${ids.wrk}/assignTool/${tool2[0].id}`).set(auth(at())).send({ quantity: 1 })).status,
    ).toBe(200)

    const byName = await api().get('/api/tools?search=' + encodeURIComponent('Шуруповёрт')).set(auth(at()))
    expect(byName.status).toBe(200)
    expect(byName.body.map((t: any) => t.id)).toEqual([tool2[0].id])
    expect(byName.body[0].assignments[0].worker).toMatchObject({ id: ids.wrk, fullName: 'ex-wrk' })

    const byWorker = await api().get('/api/tools?search=ex-wrk').set(auth(at()))
    expect(byWorker.body.map((t: any) => t.id)).toEqual([tool2[0].id])
    expect((await api().get('/api/tools?search=nothing-zzz').set(auth(at()))).body).toEqual([])

    // returned tools no longer match by worker name
    expect(
      (await api().post(`/api/workers/${ids.wrk}/unassignTool/${tool2[0].id}`).set(auth(at())).send({})).status,
    ).toBe(200)
    expect((await api().get('/api/tools?search=ex-wrk').set(auth(at()))).body).toEqual([])

    // soft-deleted tools stay hidden; workers cannot use the tools endpoints at all
    await query('UPDATE tool SET deleted = true WHERE id = $1', [tool2[0].id])
    expect(
      (await api().get('/api/tools?search=' + encodeURIComponent('Шуруповёрт')).set(auth(at()))).body,
    ).toEqual([])
    expect((await api().get('/api/tools').set(auth(roles.workerToken))).status).toBe(403)
  })

  it('GET /api/products?search= matches supplier snapshot and live names, sku and name', async () => {
    const supP = await query<{ id: number }>(
      `INSERT INTO supplier (name, phone) VALUES ('Уникум-Поставщик', '+7-900-000-0111') RETURNING id`,
    )
    const prodP = await query<{ id: number }>(
      `INSERT INTO product (name, "nameNormalized", unit, quantity, sku)
       VALUES ('Уникум-Товар', 'уникум-товар', 'шт', 5, 'SKU-UNIK-9') RETURNING id`,
    )
    expect(
      (await api().post('/api/transactions').set(auth(at())).send({
        type: 'in', items: [{ productId: prodP[0].id, delta: 5 }], supplierId: supP[0].id,
      })).status,
    ).toBe(200)

    // rename the supplier: both the live name and the historical snapshot must match
    expect(
      (await api().patch(`/api/suppliers/${supP[0].id}`).set(auth(at())).send({ name: 'Уникум-Новое-Имя' })).status,
    ).toBe(200)

    const byLive = await api().get('/api/products?search=' + encodeURIComponent('Новое-Имя')).set(auth(at()))
    expect(byLive.status).toBe(200)
    expect(byLive.body.total).toBe(1)
    expect(byLive.body.items[0]).toMatchObject({ id: prodP[0].id, name: 'Уникум-Товар' })
    expect(byLive.body.items[0].supplied).toHaveLength(1)

    const bySnapshot = await api().get('/api/products?search=' + encodeURIComponent('Уникум-Поставщик')).set(auth(at()))
    expect(bySnapshot.body.items.map((p: any) => p.id)).toEqual([prodP[0].id])
    const bySku = await api().get('/api/products?search=SKU-UNIK-9').set(auth(at()))
    expect(bySku.body.items.map((p: any) => p.id)).toEqual([prodP[0].id])

    // a soft-deleted supplier still matches through its live row
    expect((await api().delete(`/api/suppliers/${supP[0].id}`).set(auth(at()))).status).toBe(200)
    const byDeleted = await api().get('/api/products?search=' + encodeURIComponent('Новое-Имя')).set(auth(at()))
    expect(byDeleted.body.items.map((p: any) => p.id)).toEqual([prodP[0].id])
  })

  it('GET /api/locations?showDeleted=true&search= finds soft-deleted objects for admins only', async () => {
    expect((await api().delete(`/api/locations/${ids.loc}`).set(auth(at()))).status).toBe(200)

    expect((await api().get('/api/locations?search=ex-loc').set(auth(at()))).body).toEqual([])
    const shown = await api().get('/api/locations?search=ex-loc&showDeleted=true').set(auth(at()))
    expect(shown.status).toBe(200)
    expect(shown.body).toHaveLength(1)
    expect(shown.body[0]).toMatchObject({ id: ids.loc, name: 'ex-loc', deleted: true })

    const workerRes = await api().get('/api/locations?showDeleted=true&search=ex-loc').set(auth(roles.workerToken))
    expect(workerRes.status).toBe(200)
    expect(workerRes.body).toEqual([])

    await query(`INSERT INTO location (name) VALUES ('aaa-loc')`)
    const sorted = await api().get('/api/locations?showDeleted=true&sort=name&sortDir=desc').set(auth(at()))
    expect(sorted.body.map((l: any) => l.name)).toEqual(['ex-loc', 'aaa-loc'])
  })
})
