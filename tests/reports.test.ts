import { describe, it, expect, beforeEach } from 'vitest'
import { api, resetDb, seedRoles, query, createTransaction, type Roles } from './helpers'

let roles: Roles
let ids: { p1: number; p2: number; p3: number; sup: number; loc: number; wrk: number }

beforeEach(async () => {
  await resetDb()
  roles = await seedRoles()
  const p1 = await query<{ id: number }>(`INSERT INTO product (name, "nameNormalized", unit, quantity) VALUES ('rpt-A', 'rpt-a', 'шт', 5) RETURNING id`)
  const p2 = await query<{ id: number }>(`INSERT INTO product (name, "nameNormalized", unit, quantity) VALUES ('rpt-B', 'rpt-b', 'кг', 10) RETURNING id`)
  const p3 = await query<{ id: number }>(`INSERT INTO product (name, "nameNormalized", unit, quantity) VALUES ('rpt-C', 'rpt-c', 'шт', 0) RETURNING id`)
  const sup = await query<{ id: number }>(`INSERT INTO supplier (name, phone) VALUES ('rpt-sup', '+7-900-000-0001') RETURNING id`)
  const loc = await query<{ id: number }>(`INSERT INTO location (name, city) VALUES ('rpt-loc', 'Voronezh') RETURNING id`)
  const wrk = await query<{ id: number }>(`INSERT INTO worker ("fullName") VALUES ('rpt-wrk') RETURNING id`)
  ids = { p1: p1[0].id, p2: p2[0].id, p3: p3[0].id, sup: sup[0].id, loc: loc[0].id, wrk: wrk[0].id }

  const today = new Date()
  await createTransaction('in', [{ productId: ids.p1, productName: 'rpt-A', delta: 10 }], {
    supplierId: ids.sup, supplierName: 'rpt-sup', date: today,
  })
  await createTransaction(
    'out',
    [
      { productId: ids.p1, productName: 'rpt-A', delta: -3 },
      { productId: ids.p3, productName: 'rpt-C', delta: -2 },
    ],
    { workerId: ids.wrk, destinationId: ids.loc, destinationName: 'rpt-loc', date: today },
  )
})

const at = () => ({ Authorization: `Bearer ${roles.adminToken}` })

const reportPaths = [
  '/api/reports/inventory',
  '/api/reports/transactions',
  '/api/reports/top-products',
  '/api/reports/low-stock',
  '/api/reports/worker-performance',
  '/api/reports/consumption-forecast',
  '/api/reports/destination-stats',
  '/api/reports/supplier-stats',
]

const exportTypes = ['top-products', 'low-stock', 'worker-performance', 'consumption-forecast', 'destination-stats', 'supplier-stats', 'transactions']

describe('report endpoints (data present) and CSV/Excel export', () => {
  for (const p of reportPaths) {
    it(`GET ${p} -> 200`, async () => {
      const r = await api().get(p).set(at())
      expect(r.status).toBe(200)
    })
  }

  for (const type of exportTypes) {
    it(`export ${type} (csv) -> 200`, async () => {
      const r = await api().get(`/api/reports/export?type=${type}&format=csv`).set(at())
      expect(r.status).toBe(200)
      expect(String(r.headers['content-type'])).toContain('text/csv')
    })
    it(`export ${type} (excel) -> 200`, async () => {
      const r = await api().get(`/api/reports/export?type=${type}&format=excel`).set(at())
      expect(r.status).toBe(200)
    })
  }

  it('export unknown type -> 400', async () => {
    const r = await api().get('/api/reports/export?type=nope&format=csv').set(at())
    expect(r.status).toBe(400)
  })

  it('export unknown format -> 400', async () => {
    const r = await api().get('/api/reports/export?type=top-products&format=pdf').set(at())
    expect(r.status).toBe(400)
  })
})

describe('report data correctness', () => {
  it('top-products ranks by largest consumption first (out deltas are negative)', async () => {
    const r = await api().get('/api/reports/top-products').set(at())
    expect(r.status).toBe(200)
    expect(r.body).toEqual([
      { id: ids.p1, name: 'rpt-A', total: 3 },
      { id: ids.p3, name: 'rpt-C', total: 2 },
    ])
  })

  it('transactions summary counts ledger lines and groups by Moscow day', async () => {
    const r = await api().get('/api/reports/transactions').set(at())
    expect(r.status).toBe(200)
    expect(r.body.total).toBe(3)
    expect(r.body.incoming).toBe(1)
    expect(r.body.outgoing).toBe(2)
    expect(r.body.byProduct).toBeUndefined()
    expect(r.body.daily).toHaveLength(1)
    expect(r.body.daily[0]).toMatchObject({ in: 1, out: 2, total: 3 })
  })

  it('worker-performance and destination-stats aggregate per entity', async () => {
    const wp = await api().get('/api/reports/worker-performance').set(at())
    expect(wp.body).toEqual([{ workerId: ids.wrk, workerName: 'rpt-wrk', transactionCount: 2, totalQuantity: 5 }])
    const ds = await api().get('/api/reports/destination-stats').set(at())
    expect(ds.body).toEqual([{ destinationId: ids.loc, destinationName: 'rpt-loc', transactionCount: 2, totalQuantity: 5 }])
    const ss = await api().get('/api/reports/supplier-stats').set(at())
    expect(ss.body).toEqual([{ supplierId: ids.sup, supplierName: 'rpt-sup', transactionCount: 1, totalQuantity: 10 }])
  })

  it('inventory sums monthly inflow/outflow and last movement', async () => {
    const r = await api().get('/api/reports/inventory').set(at())
    expect(r.status).toBe(200)
    const a = r.body.find((p: any) => p.id === ids.p1)
    expect(a).toMatchObject({ currentStock: 5, monthlyInflow: 10, monthlyOutflow: 3 })
    expect(a.lastMovement).toBeTruthy()
    expect(a.turnoverRate).toBeCloseTo(3 / 8)
  })

  it('low-stock filters by threshold and sorts ascending', async () => {
    const r = await api().get('/api/reports/low-stock?threshold=10').set(at())
    expect(r.body.map((p: any) => p.name)).toEqual(['rpt-C', 'rpt-A', 'rpt-B'])
  })

  it('CSV export neutralizes spreadsheet formulas in text cells', async () => {
    await query(`INSERT INTO product (name, "nameNormalized", unit, quantity) VALUES ('=1+1', '=1+1', 'шт', 0)`)
    const r = await api().get('/api/reports/export?type=low-stock&format=csv').set(at())
    expect(r.status).toBe(200)
    expect(r.text).toContain("'=1+1")
  })

  it('forecast validates days and returns items running out within the 30-day horizon, including out-of-stock', async () => {
    const bad = await api().get('/api/reports/consumption-forecast?days=0').set(at())
    expect(bad.status).toBe(400)
    // p1: 3 consumed over 30 days → avg 0.1/day → 5 stock → 50 days left → excluded.
    // p3: 0 stock, 2 consumed → 0 days left → included (was previously filtered out by quantity > 0).
    const r = await api().get('/api/reports/consumption-forecast?days=30').set(at())
    expect(r.status).toBe(200)
    expect(r.body).toHaveLength(1)
    expect(r.body[0]).toMatchObject({
      productId: ids.p3,
      productName: 'rpt-C',
      currentStock: 0,
      avgDailyConsumption: 2 / 30,
      daysToStockout: 0,
    })
  })

  it('exports watch the content: aggregated transactions CSV and a direct XLSX file', async () => {
    const csv = await api().get('/api/reports/export?type=transactions&format=csv').set(at())
    expect(csv.status).toBe(200)
    expect(csv.text).toContain('ID,Дата,Товар,Количество,Тип,Поставщик,Объект,Работник,Примечание')
    // one line per transaction, with per-product quantities aggregated inside the cell
    const lines = csv.text.replace(/^\uFEFF/, '').trim().split(/\r?\n/)
    expect(lines).toHaveLength(3) // header + 2 transactions
    expect(csv.text).toContain('rpt-A(3), rpt-C(2)')
    expect(csv.headers['content-disposition']).toContain('.csv')

    const xlsx = await api()
      .get('/api/reports/export?type=transactions&format=xlsx')
      .set(at())
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => callback(null, Buffer.concat(chunks)))
      })
    expect(xlsx.status).toBe(200)
    expect(Buffer.isBuffer(xlsx.body)).toBe(true)
    expect(xlsx.body.subarray(0, 2).toString('latin1')).toBe('PK') // xlsx is a zip container
    const disposition = String(xlsx.headers['content-disposition'])
    const filenameStar = decodeURIComponent(disposition.split("filename*=UTF-8''")[1] || '')
    expect(filenameStar).toMatch(/^Проводки-\d{4}-\d{2}-\d{2}\.xlsx$/)
  })
})

describe('per-entity report (GET /api/reports/entity) and entity export', () => {
  const entityUrl = (type: string, id: number, extra = '') =>
    `/api/reports/entity?entityType=${type}&entityId=${id}${extra ? '&' + extra : ''}`

  const moscowToday = () =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date())

  it('product report: profile, totals, daily movement, breakdowns and per-product item filter', async () => {
    const r = await api().get(entityUrl('product', ids.p1)).set(at())
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({
      entityType: 'product',
      entityId: ids.p1,
      period: { from: null, to: null },
    })
    expect(r.body.entity).toMatchObject({ id: ids.p1, name: 'rpt-A', deleted: false })
    expect(r.body.entity.details).toEqual(
      expect.arrayContaining([
        { label: 'Единица измерения', value: 'шт' },
        { label: 'Остаток на складе', value: '5 шт' },
      ]),
    )
    expect(r.body.summary).toMatchObject({
      transactions: 2,
      incomingTransactions: 1,
      outgoingTransactions: 1,
      incomingQuantity: 10,
      outgoingQuantity: 3,
      totalQuantity: 13,
      currentStock: 5,
      unit: 'шт',
    })
    expect(r.body.summary.lastTransaction).toBeTruthy()

    expect(r.body.daily).toHaveLength(1)
    expect(r.body.daily[0]).toMatchObject({ incoming: 10, outgoing: 3 })

    expect(r.body.breakdowns.map((b: any) => b.key)).toEqual(['suppliers', 'destinations'])
    const suppliers = r.body.breakdowns[0]
    expect(suppliers.title).toBe('Поставщики')
    expect(suppliers.rows).toEqual([
      expect.objectContaining({ id: ids.sup, name: 'rpt-sup', transactions: 1, quantity: 10 }),
    ])
    const destinations = r.body.breakdowns[1]
    expect(destinations.rows).toEqual([
      expect.objectContaining({ id: ids.loc, name: 'rpt-loc', transactions: 1, quantity: 3 }),
    ])

    // newest first; for a product report each transaction only lists this product's item
    expect(r.body.recentTransactions).toHaveLength(2)
    expect(r.body.recentTransactions[0]).toMatchObject({
      type: 'out',
      quantity: 3,
      destinationName: 'rpt-loc',
      workerName: 'rpt-wrk',
      items: [{ productId: ids.p1, productName: 'rpt-A', delta: -3 }],
    })
    expect(r.body.recentTransactions[1]).toMatchObject({
      type: 'in',
      quantity: 10,
      supplierName: 'rpt-sup',
      items: [{ productId: ids.p1, productName: 'rpt-A', delta: 10 }],
    })

    const p3 = await api().get(entityUrl('product', ids.p3)).set(at())
    expect(p3.status).toBe(200)
    expect(p3.body.summary).toMatchObject({
      transactions: 1, incomingTransactions: 0, outgoingTransactions: 1,
      incomingQuantity: 0, outgoingQuantity: 2, totalQuantity: 2, currentStock: 0, unit: 'шт',
    })
    expect(p3.body.recentTransactions[0]).toMatchObject({
      quantity: 2,
      items: [{ productId: ids.p3, productName: 'rpt-C', delta: -2 }],
    })

    // a product with no movements still returns a zeroed report
    const p2 = await api().get(entityUrl('product', ids.p2)).set(at())
    expect(p2.status).toBe(200)
    expect(p2.body.summary.transactions).toBe(0)
    expect(p2.body.daily).toEqual([])
    expect(p2.body.recentTransactions).toEqual([])
    expect(p2.body.breakdowns.map((b: any) => b.rows)).toEqual([[], []])
  })

  it('worker report: aggregates all items of the worker transactions and supports soft-deleted workers', async () => {
    const r = await api().get(entityUrl('worker', ids.wrk)).set(at())
    expect(r.status).toBe(200)
    expect(r.body.entity).toMatchObject({ id: ids.wrk, name: 'rpt-wrk', deleted: false })
    expect(r.body.entity.details.map((d: any) => d.label)).toEqual(['Должность', 'Телефон', 'Создан'])
    expect(r.body.summary).toMatchObject({
      transactions: 1,
      incomingTransactions: 0,
      outgoingTransactions: 1,
      incomingQuantity: 0,
      outgoingQuantity: 5,
      totalQuantity: 5,
      currentStock: null,
      unit: null,
    })
    expect(r.body.daily).toHaveLength(1)
    expect(r.body.daily[0]).toMatchObject({ incoming: 0, outgoing: 5 })

    expect(r.body.breakdowns.map((b: any) => b.key)).toEqual(['products', 'destinations'])
    expect(r.body.breakdowns[0].rows).toEqual([
      expect.objectContaining({ id: ids.p1, name: 'rpt-A', unit: 'шт', transactions: 1, quantity: 3 }),
      expect.objectContaining({ id: ids.p3, name: 'rpt-C', unit: 'шт', transactions: 1, quantity: 2 }),
    ])
    expect(r.body.breakdowns[1].rows).toEqual([
      expect.objectContaining({ id: ids.loc, name: 'rpt-loc', transactions: 1, quantity: 5 }),
    ])
    expect(r.body.recentTransactions).toHaveLength(1)
    expect(r.body.recentTransactions[0].items).toHaveLength(2)
    expect(r.body.recentTransactions[0]).toMatchObject({ quantity: 5, workerName: 'rpt-wrk' })

    await query('UPDATE worker SET deleted = true WHERE id = $1', [ids.wrk])
    const deleted = await api().get(entityUrl('worker', ids.wrk)).set(at())
    expect(deleted.status).toBe(200)
    expect(deleted.body.entity.deleted).toBe(true)
    expect(deleted.body.summary.transactions).toBe(1)
  })

  it('supplier and destination reports cover soft-deleted entities and their breakdowns', async () => {
    const sup = await api().get(entityUrl('supplier', ids.sup)).set(at())
    expect(sup.status).toBe(200)
    expect(sup.body.entity).toMatchObject({ id: ids.sup, name: 'rpt-sup', deleted: false })
    expect(sup.body.entity.details.map((d: any) => d.label)).toEqual(['Телефон', 'Email', 'Создан'])
    expect(sup.body.summary).toMatchObject({
      transactions: 1,
      incomingTransactions: 1,
      outgoingTransactions: 0,
      incomingQuantity: 10,
      outgoingQuantity: 0,
      totalQuantity: 10,
      currentStock: null,
      unit: null,
    })
    expect(sup.body.breakdowns.map((b: any) => b.key)).toEqual(['products'])
    expect(sup.body.breakdowns[0].rows).toEqual([
      expect.objectContaining({ id: ids.p1, name: 'rpt-A', unit: 'шт', transactions: 1, quantity: 10 }),
    ])
    expect(sup.body.recentTransactions).toHaveLength(1)

    const loc = await api().get(entityUrl('destination', ids.loc)).set(at())
    expect(loc.status).toBe(200)
    expect(loc.body.entity).toMatchObject({ id: ids.loc, name: 'rpt-loc', deleted: false })
    expect(loc.body.entity.details.map((d: any) => d.label)).toEqual(['Город', 'Район', 'Адрес', 'Создан'])
    expect(loc.body.summary).toMatchObject({
      transactions: 1,
      incomingTransactions: 0,
      outgoingTransactions: 1,
      incomingQuantity: 0,
      outgoingQuantity: 5,
      totalQuantity: 5,
      currentStock: null,
      unit: null,
    })
    expect(loc.body.breakdowns.map((b: any) => b.key)).toEqual(['products', 'workers'])
    expect(loc.body.breakdowns[0].rows.map((x: any) => [x.id, x.quantity])).toEqual([
      [ids.p1, 3],
      [ids.p3, 2],
    ])
    expect(loc.body.breakdowns[1].rows).toEqual([
      expect.objectContaining({ id: ids.wrk, name: 'rpt-wrk', transactions: 1, quantity: 5 }),
    ])

    // soft-deleted supplier and destination keep their full history
    await query('UPDATE supplier SET deleted = true WHERE id = $1', [ids.sup])
    await query('UPDATE location SET deleted = true WHERE id = $1', [ids.loc])
    const supDeleted = await api().get(entityUrl('supplier', ids.sup)).set(at())
    expect(supDeleted.status).toBe(200)
    expect(supDeleted.body.entity.deleted).toBe(true)
    expect(supDeleted.body.summary.transactions).toBe(1)
    const locDeleted = await api().get(entityUrl('destination', ids.loc)).set(at())
    expect(locDeleted.status).toBe(200)
    expect(locDeleted.body.entity.deleted).toBe(true)
    expect(locDeleted.body.summary.transactions).toBe(1)
  })

  it('filters by period and treats from/to as Moscow calendar days', async () => {
    const old = await api().get(entityUrl('product', ids.p1, 'from=2020-01-01&to=2020-01-02')).set(at())
    expect(old.status).toBe(200)
    expect(old.body.period.from).toBeTruthy()
    expect(old.body.period.to).toBeTruthy()
    expect(old.body.summary).toMatchObject({
      transactions: 0, incomingTransactions: 0, outgoingTransactions: 0,
      incomingQuantity: 0, outgoingQuantity: 0, totalQuantity: 0,
    })
    expect(old.body.summary.lastTransaction).toBeNull()
    expect(old.body.daily).toEqual([])
    expect(old.body.recentTransactions).toEqual([])
    expect(old.body.breakdowns.map((b: any) => b.rows)).toEqual([[], []])
    expect(old.body.entity.name).toBe('rpt-A')

    const today = moscowToday()
    const inPeriod = await api().get(entityUrl('product', ids.p1, `from=${today}&to=${today}`)).set(at())
    expect(inPeriod.status).toBe(200)
    expect(inPeriod.body.summary.transactions).toBe(2)

    const invalid = await api().get(entityUrl('product', ids.p1, 'from=not-a-date')).set(at())
    expect(invalid.status).toBe(400)
  })

  it('validates parameters, returns 404 for missing / hard-deleted products and rejects workers', async () => {
    expect((await api().get('/api/reports/entity').set(at())).status).toBe(400)
    expect((await api().get('/api/reports/entity?entityType=nope&entityId=1').set(at())).status).toBe(400)
    expect((await api().get('/api/reports/entity?entityType=product').set(at())).status).toBe(400)
    expect((await api().get('/api/reports/entity?entityType=product&entityId=abc').set(at())).status).toBe(400)
    expect((await api().get(entityUrl('product', 999999)).set(at())).status).toBe(404)
    expect((await api().get(entityUrl('worker', 999999)).set(at())).status).toBe(404)
    expect((await api().get(entityUrl('supplier', 999999)).set(at())).status).toBe(404)
    expect((await api().get(entityUrl('destination', 999999)).set(at())).status).toBe(404)

    const workerRes = await api().get(entityUrl('product', ids.p1)).set({ Authorization: `Bearer ${roles.workerToken}` })
    expect(workerRes.status).toBe(403)

    // hard-deleted products are gone from the directory (history stays in the journal)
    const doomed = await query<{ id: number }>(
      `INSERT INTO product (name, "nameNormalized", unit, quantity) VALUES ('rpt-doomed', 'rpt-doomed', 'шт', 2) RETURNING id`,
    )
    const tx = await createTransaction('in', [{ productId: doomed[0].id, productName: 'rpt-doomed', delta: 2 }], {
      supplierId: ids.sup, supplierName: 'rpt-sup',
    })
    expect((await api().delete(`/api/products/${doomed[0].id}`).set(at())).status).toBe(200)
    expect((await api().get(entityUrl('product', doomed[0].id)).set(at())).status).toBe(404)

    const journal = await api().get('/api/transactions?search=' + encodeURIComponent('rpt-doomed')).set(at())
    expect(journal.status).toBe(200)
    expect(journal.body.items.map((t: any) => t.id)).toContain(tx.id)
  })

  it('exports a single entity to CSV and XLSX, including soft-deleted entities', async () => {
    const csv = await api()
      .get(`/api/reports/export?type=entity&entityType=product&entityId=${ids.p1}&format=csv`)
      .set(at())
    expect(csv.status).toBe(200)
    expect(String(csv.headers['content-type'])).toContain('text/csv')
    expect(csv.text).toContain('ID,Дата,Тип,Товар,Количество,Поставщик,Объект,Сотрудник,Автор,Примечание')
    expect(csv.text).toContain('rpt-A(10)')
    expect(csv.text).toContain('rpt-A(3)')
    expect(csv.text).toContain('Приход')
    expect(csv.text).toContain('Расход')
    const csvName = decodeURIComponent(
      String(csv.headers['content-disposition']).split("filename*=UTF-8''")[1] || '',
    )
    expect(csvName).toMatch(/^Отчет-Товар-rpt-A-.+\.csv$/)

    const xlsx = await api()
      .get(`/api/reports/export?type=entity&entityType=worker&entityId=${ids.wrk}&format=xlsx`)
      .set(at())
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => callback(null, Buffer.concat(chunks)))
      })
    expect(xlsx.status).toBe(200)
    expect(Buffer.isBuffer(xlsx.body)).toBe(true)
    expect(xlsx.body.subarray(0, 2).toString('latin1')).toBe('PK')
    const xlsxName = decodeURIComponent(
      String(xlsx.headers['content-disposition']).split("filename*=UTF-8''")[1] || '',
    )
    expect(xlsxName).toMatch(/^Отчет-Сотрудник-rpt-wrk-.+\.xlsx$/)

    // soft-deleted supplier export still works and keeps the snapshot name
    await query('UPDATE supplier SET deleted = true WHERE id = $1', [ids.sup])
    const supCsv = await api()
      .get(`/api/reports/export?type=entity&entityType=supplier&entityId=${ids.sup}&format=csv`)
      .set(at())
    expect(supCsv.status).toBe(200)
    expect(supCsv.text).toContain('rpt-sup')
    expect(supCsv.text).toContain('rpt-A(10)')

    // validation and authorization
    expect((await api().get('/api/reports/export?type=entity&format=csv').set(at())).status).toBe(400)
    expect(
      (await api().get('/api/reports/export?type=entity&entityType=product&format=csv').set(at())).status,
    ).toBe(400)
    expect(
      (await api().get('/api/reports/export?type=entity&entityType=product&entityId=999999&format=csv').set(at())).status,
    ).toBe(404)
    expect(
      (await api()
        .get(`/api/reports/export?type=entity&entityType=product&entityId=${ids.p1}&format=csv`)
        .set({ Authorization: `Bearer ${roles.workerToken}` })).status,
    ).toBe(403)
  })
})
