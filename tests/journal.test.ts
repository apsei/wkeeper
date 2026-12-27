import { describe, it, expect, beforeEach } from 'vitest'
import {
  api,
  createProduct,
  createSupplier,
  createLocation,
  createWorkerEntity,
  createTransaction,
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

const admin = () => ({ Authorization: `Bearer ${roles.adminToken}` })

async function seedTx(type: 'in' | 'out', productNames: string[], deltas: number[], extra: Parameters<typeof createTransaction>[2] = {}) {
  const products = []
  for (const name of productNames) {
    const rows = await query<{ id: number }>(
      `INSERT INTO product (name, "nameNormalized", unit, quantity) VALUES ($1, $2, 'шт', 1000)
       ON CONFLICT ("nameNormalized") DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [name, name.toLowerCase()],
    )
    products.push({ id: rows[0].id, name })
  }
  const signed = type === 'out' ? deltas.map((d) => -Math.abs(d)) : deltas.map((d) => Math.abs(d))
  return createTransaction(
    type,
    products.map((p, i) => ({ productId: p.id, productName: p.name, delta: signed[i] })),
    extra,
  )
}

describe('transactions journal (GET /api/transactions)', () => {
  it('returns one grouped row per transaction with nested items and matching total', async () => {
    const tx = await seedTx('out', ['Отвертка', 'Пиво'], [2, 3], { note: 'группа' })
    const r = await api().get('/api/transactions').set(admin())
    expect(r.status).toBe(200)
    expect(r.body.total).toBe(1)
    expect(r.body.items).toHaveLength(1)

    const row = r.body.items[0]
    expect(row.id).toBe(tx.id)
    expect(row.delta).toBe(5)
    expect(row.productName).toBe('Отвертка, Пиво')
    expect(row.note).toBe('группа')
    expect(row.authorUsername).toBeNull()
    expect(row.editCount).toBe(0)
    expect(row.supplier).toBeNull()
    expect(row.destination).toBeNull()
    expect(row.worker).toBeNull()
    expect(row.items).toHaveLength(2)
    expect(row.items[0]).toMatchObject({ productName: 'Отвертка', delta: -2, product: { name: 'Отвертка' } })
    expect(row.items[1]).toMatchObject({ productName: 'Пиво', delta: -3, product: { name: 'Пиво' } })
  })

  it('includes supplier, destination, worker and author in the grouped row', async () => {
    const sup = await createSupplier('ООО Рога')
    const loc = await createLocation('Объект Юпитер')
    const wrk = await createWorkerEntity({ fullName: 'Работяга 1' })
    const product = await createProduct({ name: 'Саморез', quantity: 100 })
    const created = await api().post('/api/transactions').set(admin()).send({
      type: 'out',
      items: [{ productId: product.id, delta: 4 }],
      supplierId: sup.id,
      destinationId: loc.id,
      workerId: wrk.id,
      note: 'выдано',
    })
    expect(created.status).toBe(200)

    const r = await api().get('/api/transactions').set(admin())
    const row = r.body.items[0]
    expect(row).toMatchObject({
      supplierId: sup.id,
      supplierName: 'ООО Рога',
      destinationId: loc.id,
      destinationName: 'Объект Юпитер',
      workerId: wrk.id,
      workerName: 'Работяга 1',
      authorUsername: 'admin',
      note: 'выдано',
    })
    expect(row.supplier).toEqual({ id: sup.id, name: 'ООО Рога' })
    expect(row.destination).toEqual({ id: loc.id, name: 'Объект Юпитер' })
    expect(row.worker).toEqual({ id: wrk.id, fullName: 'Работяга 1' })
  })

  it('quantity sort happens in SQL before LIMIT (runs across pages, not within one page)', async () => {
    const small = await seedTx('in', ['A'], [2])
    const large = await seedTx('in', ['B'], [10])
    const medium = await seedTx('in', ['C'], [5])

    const page1 = await api().get('/api/transactions?sort=quantity_desc&limit=2&page=1').set(admin())
    expect(page1.status).toBe(200)
    expect(page1.body.total).toBe(3)
    expect(page1.body.limit).toBe(2)
    expect(page1.body.items.map((t: any) => t.delta)).toEqual([10, 5])
    expect(page1.body.items[0].id).toBe(large.id)

    const page2 = await api().get('/api/transactions?sort=quantity_desc&limit=2&page=2').set(admin())
    expect(page2.body.items.map((t: any) => t.delta)).toEqual([2])
    expect(page2.body.items[0].id).toBe(small.id)

    const asc = await api().get('/api/transactions?sort=quantity_asc&limit=10').set(admin())
    expect(asc.body.items.map((t: any) => t.delta)).toEqual([2, 5, 10])
    expect(asc.body.items[2].id).toBe(large.id)
    expect(medium.id).toBeTruthy()
  })

  it('product sort orders transactions by their product list', async () => {
    await seedTx('in', ['beta'], [1])
    await seedTx('in', ['alpha'], [1])
    const multi = await seedTx('in', ['alpha', 'beta'], [1, 1])

    const asc = await api().get('/api/transactions?sort=product_asc&limit=10').set(admin())
    expect(asc.body.items.map((t: any) => t.productName)).toEqual(['alpha', 'alpha, beta', 'beta'])

    const desc = await api().get('/api/transactions?sort=product_desc&limit=10').set(admin())
    expect(desc.body.items.map((t: any) => t.productName)).toEqual(['beta', 'alpha, beta', 'alpha'])
    expect(asc.body.items[1].id).toBe(multi.id)
  })

  it('caps limit at 500, falls back to 200 for invalid limits, and pages by transactions', async () => {
    await seedTx('in', ['p1'], [1])
    await seedTx('in', ['p2'], [1])
    await seedTx('in', ['p3'], [1])

    const huge = await api().get('/api/transactions?limit=100000').set(admin())
    expect(huge.status).toBe(200)
    expect(huge.body.limit).toBe(500)

    for (const bad of ['0', '-5', 'abc']) {
      const r = await api().get(`/api/transactions?limit=${bad}`).set(admin())
      expect(r.status).toBe(200)
      expect(r.body.limit).toBe(200)
    }

    const p1 = await api().get('/api/transactions?limit=2&page=1&sort=date_asc').set(admin())
    const p2 = await api().get('/api/transactions?limit=2&page=2&sort=date_asc').set(admin())
    expect(p1.body.total).toBe(3)
    expect(p1.body.items).toHaveLength(2)
    expect(p2.body.items).toHaveLength(1)
    const ids = [...p1.body.items, ...p2.body.items].map((t: any) => t.id)
    expect(new Set(ids).size).toBe(3)
  })

  it('filters by product/entity/search while still returning grouped rows', async () => {
    const alpha = await seedTx('in', ['alpha'], [1])
    const beta = await seedTx('out', ['beta'], [1])
    const alphaProduct = (await query<{ id: number }>(`SELECT id FROM product WHERE "nameNormalized" = 'alpha'`))[0]

    const byProduct = await api().get(`/api/transactions?productId=${alphaProduct.id}`).set(admin())
    expect(byProduct.body.items.map((t: any) => t.id)).toEqual([alpha.id])

    const bySearch = await api().get('/api/transactions?search=alpha').set(admin())
    expect(bySearch.body.items.map((t: any) => t.id)).toEqual([alpha.id])

    const bySearchProduct = await api().get('/api/transactions?searchProduct=beta').set(admin())
    expect(bySearchProduct.body.items.map((t: any) => t.id)).toEqual([beta.id])

    const byEntity = await api().get(`/api/transactions?entityType=product&entityId=${alphaProduct.id}`).set(admin())
    expect(byEntity.body.items.map((t: any) => t.id)).toEqual([alpha.id])

    const none = await api().get('/api/transactions?searchProduct=zzz-nothing').set(admin())
    expect(none.status).toBe(200)
    expect(none.body.items).toEqual([])
    expect(none.body.total).toBe(0)
  })

  it('keeps /api/transactions/recent as a flat item list for the dashboard', async () => {
    const tx = await seedTx('out', ['alpha', 'beta'], [2, 3])
    const r = await api().get('/api/transactions/recent').set(admin())
    expect(r.status).toBe(200)
    expect(r.body).toHaveLength(2)
    expect(r.body[0].id).toBe(tx.id)
    expect(r.body[0]).not.toHaveProperty('items')
    expect(r.body.map((i: any) => i.delta).sort((a: number, b: number) => a - b)).toEqual([-3, -2])
  })
})

describe('transactions journal search keeps deleted entities findable', () => {
  it('finds transactions by a hard-deleted product snapshot name and SKU', async () => {
    const pid = (
      await query<{ id: number }>(
        `INSERT INTO product (name, "nameNormalized", unit, quantity, sku)
         VALUES ('Исчезнувший товар', 'исчезнувший товар', 'шт', 0, 'SKU-OLD-77') RETURNING id`,
      )
    )[0].id
    const tx = await createTransaction('out', [{ productId: pid, productName: 'Исчезнувший товар', delta: -2 }], {
      note: 'списание',
    })
    await query('UPDATE "TransactionItem" SET "productSku" = $1 WHERE "transactionId" = $2', ['SKU-OLD-77', tx.id])

    const del = await api().delete(`/api/products/${pid}`).set(admin())
    expect(del.status).toBe(200)
    expect(await query('SELECT id FROM product WHERE id = $1', [pid])).toHaveLength(0)

    for (const qs of [
      'search=' + encodeURIComponent('Исчезнувший'),
      'searchProduct=' + encodeURIComponent('исчезнувший'),
      'search=' + encodeURIComponent('SKU-OLD-77'),
    ]) {
      const r = await api().get('/api/transactions?' + qs).set(admin())
      expect(r.status).toBe(200)
      expect(r.body.total).toBe(1)
      expect(r.body.items[0]).toMatchObject({ id: tx.id, productName: 'Исчезнувший товар' })
      expect(r.body.items[0].items[0]).toMatchObject({
        productId: null,
        productName: 'Исчезнувший товар',
        productSku: 'SKU-OLD-77',
        product: null,
      })
    }
  })

  it('finds transactions by soft-deleted supplier, destination, worker, author and note, including pre-rename snapshots', async () => {
    const sup = await createSupplier('Поставщик-Архив-77')
    const loc = await createLocation('Объект-Архив-77')
    const wrk = await createWorkerEntity({ fullName: 'Архивный Работник-77' })
    const prod = await createProduct({ name: 'Товар-77', quantity: 100 })

    const created = await api().post('/api/transactions').set(admin()).send({
      type: 'out',
      items: [{ productId: prod.id, delta: 4 }],
      supplierId: sup.id,
      destinationId: loc.id,
      workerId: wrk.id,
      note: 'архивная операция',
    })
    expect(created.status).toBe(200)
    const txId = created.body.transaction.id

    for (const id of [sup.id, loc.id, wrk.id]) {
      // soft-delete counterparties one by one through their own endpoints
      if (id === sup.id) expect((await api().delete(`/api/suppliers/${id}`).set(admin())).status).toBe(200)
      if (id === loc.id) expect((await api().delete(`/api/locations/${id}`).set(admin())).status).toBe(200)
      if (id === wrk.id) expect((await api().delete(`/api/workers/${id}`).set(admin())).status).toBe(200)
    }
    // Rename the already soft-deleted supplier directly: the old name only survives in the
    // transaction snapshot, the new one only in the live directory row.
    await query('UPDATE supplier SET name = $1 WHERE id = $2', ['Переименованный-77', sup.id])

    const queries = [
      ['Поставщик-Архив-77', 'snapshot supplier'],
      ['Переименованный-77', 'live supplier'],
      ['Объект-Архив-77', 'deleted destination'],
      ['Архивный Работник-77', 'deleted worker'],
      ['архивная операция', 'note'],
      ['admin', 'author'],
    ] as const
    for (const [needle, label] of queries) {
      const r = await api().get('/api/transactions?search=' + encodeURIComponent(needle)).set(admin())
      expect(r.status, label).toBe(200)
      expect(r.body.total, label).toBe(1)
      expect(r.body.items[0].id, label).toBe(txId)
      expect(r.body.items[0]).toMatchObject(
        {
          supplierName: 'Поставщик-Архив-77',
          destinationName: 'Объект-Архив-77',
          workerName: 'Архивный Работник-77',
          authorUsername: 'admin',
          note: 'архивная операция',
        },
        label,
      )
    }

    // Entity filters keep working for soft-deleted directory rows.
    for (const [entityType, entityId] of [
      ['supplier', sup.id],
      ['destination', loc.id],
      ['worker', wrk.id],
    ] as const) {
      const r = await api().get(`/api/transactions?entityType=${entityType}&entityId=${entityId}`).set(admin())
      expect(r.status, entityType).toBe(200)
      expect(r.body.items.map((t: any) => t.id), entityType).toEqual([txId])
    }
  })
})
