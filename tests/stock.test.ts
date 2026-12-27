import { describe, it, expect, beforeEach } from 'vitest'
import {
  api,
  createProduct,
  createSupplier,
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

async function ledger(productId: number): Promise<number> {
  const rows = await query<{ total: string }>(
    'SELECT COALESCE(SUM(delta), 0)::bigint AS total FROM "TransactionItem" WHERE "productId" = $1',
    [productId],
  )
  return Number(rows[0].total)
}

async function qty(productId: number): Promise<number> {
  const rows = await query<{ quantity: number }>('SELECT quantity FROM product WHERE id = $1', [productId])
  return rows[0].quantity
}

describe('stock math', () => {
  it('adjust in/out keeps product.quantity equal to the ledger', async () => {
    const p = await createProduct()
    const in1 = await api().post(`/api/products/${p.id}/adjust`).set(admin()).send({ type: 'in', delta: 10 })
    expect(in1.status).toBe(200)
    expect(in1.body.newQty).toBe(10)
    const out1 = await api().post(`/api/products/${p.id}/adjust`).set(admin()).send({ type: 'out', delta: 4 })
    expect(out1.status).toBe(200)

    expect(await qty(p.id)).toBe(6)
    expect(await ledger(p.id)).toBe(6)
  })

  it('out beyond available stock is rejected (400) and does not change balance', async () => {
    const p = await createProduct()
    await api().post(`/api/products/${p.id}/adjust`).set(admin()).send({ type: 'in', delta: 2 })
    const res = await api().post(`/api/products/${p.id}/adjust`).set(admin()).send({ type: 'out', delta: 5 })
    expect(res.status).toBe(400)
    expect(res.body.error).toContain('not enough stock')
    expect(await qty(p.id)).toBe(2)
    expect(await ledger(p.id)).toBe(2)
  })

  it('in beyond max stock is rejected (400) and does not change balance', async () => {
    const p = await createProduct({ quantity: 65530 })
    const res = await api().post(`/api/products/${p.id}/adjust`).set(admin()).send({ type: 'in', delta: 10 })
    expect(res.status).toBe(400)
    expect(res.body.error).toContain('exceeds max stock')
    expect(await qty(p.id)).toBe(65530)
    expect(await ledger(p.id)).toBe(0)
  })

  it('bulk-adjust updates each product and matches the ledger', async () => {
    const p1 = await createProduct()
    const p2 = await createProduct()
    const res = await api().post('/api/transactions/bulk-adjust').set(admin()).send({
      type: 'in',
      items: [{ productId: p1.id, delta: 10 }, { productId: p2.id, delta: 20 }],
    })
    expect(res.status).toBe(200)
    expect(await qty(p1.id)).toBe(10)
    expect(await qty(p2.id)).toBe(20)
    expect(await ledger(p1.id)).toBe(10)
    expect(await ledger(p2.id)).toBe(20)
  })

  it('bulk-adjust rolls back every product when one of them lacks stock', async () => {
    const p1 = await createProduct({ quantity: 10 })
    const p2 = await createProduct({ quantity: 1 })
    const res = await api().post('/api/transactions/bulk-adjust').set(admin()).send({
      type: 'out',
      items: [{ productId: p1.id, delta: 5 }, { productId: p2.id, delta: 5 }],
    })
    expect(res.status).toBe(400)
    expect(await qty(p1.id)).toBe(10)
    expect(await qty(p2.id)).toBe(1)
    expect(await ledger(p1.id)).toBe(0)
  })

  it('multi-item transaction adjusts each product and matches the ledger', async () => {
    const p1 = await createProduct()
    const p2 = await createProduct()
    await api().post(`/api/products/${p1.id}/adjust`).set(admin()).send({ type: 'in', delta: 10 })
    await api().post(`/api/products/${p2.id}/adjust`).set(admin()).send({ type: 'in', delta: 20 })

    const res = await api().post('/api/transactions').set(admin()).send({
      type: 'out',
      items: [{ productId: p1.id, delta: 3 }, { productId: p2.id, delta: 4 }],
    })
    expect(res.status).toBe(200)
    expect(await qty(p1.id)).toBe(7)
    expect(await qty(p2.id)).toBe(16)
    expect(await ledger(p1.id)).toBe(7)
    expect(await ledger(p2.id)).toBe(16)
    expect(res.body.items).toHaveLength(2)
  })

  it('duplicate product lines in one transaction are summed before the stock check', async () => {
    const p = await createProduct({ quantity: 5 })
    const res = await api().post('/api/transactions').set(admin()).send({
      type: 'out',
      items: [{ productId: p.id, delta: 3 }, { productId: p.id, delta: 3 }],
    })
    expect(res.status).toBe(400)
    expect(await qty(p.id)).toBe(5)
    expect(await ledger(p.id)).toBe(0)
  })

  it('create product with quantity > 0 writes the initial ledger in the same transaction', async () => {
    const supplier = await createSupplier('ООО Поставщик')
    const res = await api().post('/api/products').set(admin()).send({
      name: 'new-with-stock',
      unit: 'шт',
      quantity: 7,
      supplierId: supplier.id,
    })
    expect(res.status).toBe(200)
    const product = res.body
    expect(product.quantity).toBe(7)
    expect(await ledger(product.id)).toBe(7)

    const txs = await query<{ type: string; supplierName: string | null; authorId: number | null }>(
      `SELECT t.type, t."supplierName", t."authorId"
         FROM "transaction" t
         JOIN "TransactionItem" ti ON ti."transactionId" = t.id
        WHERE ti."productId" = $1`,
      [product.id],
    )
    expect(txs).toHaveLength(1)
    expect(txs[0]).toMatchObject({ type: 'in', supplierName: 'ООО Поставщик', authorId: roles.admin.id })
  })

  it('create product with initial stock is atomic: an invalid supplier leaves no product behind', async () => {
    const res = await api().post('/api/products').set(admin()).send({
      name: 'should-not-exist',
      unit: 'шт',
      quantity: 5,
      supplierId: 99999999,
    })
    expect(res.status).toBe(404)
    const rows = await query(`SELECT id FROM product WHERE "nameNormalized" = 'should-not-exist'`)
    expect(rows).toHaveLength(0)
  })

  it('create product with zero quantity creates no transaction', async () => {
    const res = await api().post('/api/products').set(admin()).send({ name: 'zero-stock', unit: 'шт', quantity: 0 })
    expect(res.status).toBe(200)
    const txs = await query('SELECT id FROM "transaction"')
    expect(txs).toHaveLength(0)
  })

  it('editing a note is recorded as a separate TransactionEdit entity', async () => {
    const p = await createProduct({ quantity: 10 })
    const created = await api().post(`/api/products/${p.id}/adjust`).set(admin()).send({ type: 'in', delta: 1 })
    const txId = created.body.transaction.id

    const first = await api().patch(`/api/transactions/${txId}`).set(admin()).send({ note: 'первое' })
    expect(first.status).toBe(200)
    expect(first.body.note).toBe('первое')

    // Saving the same note again must not create a duplicate edit record.
    const same = await api().patch(`/api/transactions/${txId}`).set(admin()).send({ note: 'первое' })
    expect(same.status).toBe(200)

    const second = await api().patch(`/api/transactions/${txId}`).set(admin()).send({ note: 'второе' })
    expect(second.status).toBe(200)

    const edits = await api().get(`/api/transactions/${txId}/edits`).set(admin())
    expect(edits.status).toBe(200)
    expect(edits.body).toHaveLength(2)
    expect(edits.body[0]).toMatchObject({
      transactionId: txId,
      userId: roles.admin.id,
      username: 'admin',
      action: 'note',
      beforeData: { note: null },
      afterData: { note: 'первое' },
    })
    expect(edits.body[1]).toMatchObject({ beforeData: { note: 'первое' }, afterData: { note: 'второе' } })

    // Clearing the note is also recorded.
    const cleared = await api().patch(`/api/transactions/${txId}`).set(admin()).send({ note: null })
    expect(cleared.status).toBe(200)
    expect(cleared.body.note).toBeNull()
    const editsAfter = await api().get(`/api/transactions/${txId}/edits`).set(admin())
    expect(editsAfter.body).toHaveLength(3)

    // The journal exposes the edit count so the UI can mark edited rows.
    const list = await api().get('/api/transactions').set(admin())
    expect(list.body.items[0].editCount).toBe(3)
  })

  it('item-level mutation endpoints no longer exist (corrections are new transactions)', async () => {
    const p = await createProduct()
    await api().post(`/api/products/${p.id}/adjust`).set(admin()).send({ type: 'in', delta: 10 })
    const created = await api().post('/api/transactions').set(admin()).send({
      type: 'out',
      items: [{ productId: p.id, delta: 3 }],
    })
    const txId = created.body.transaction.id
    const itemId = created.body.items[0].id

    const add = await api().post(`/api/transactions/${txId}/items`).set(admin()).send({ productId: p.id, delta: 1 })
    expect(add.status).toBe(404)
    const patch = await api().patch(`/api/transactions/${txId}/items/${itemId}`).set(admin()).send({ delta: 5 })
    expect(patch.status).toBe(404)
    const del = await api().delete(`/api/transactions/${txId}/items/${itemId}`).set(admin())
    expect(del.status).toBe(404)

    // The ledger is untouched; a compensating transaction is the supported correction path.
    expect(await qty(p.id)).toBe(7)
    expect(await ledger(p.id)).toBe(7)
  })
})
