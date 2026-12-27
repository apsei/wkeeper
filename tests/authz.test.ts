import { describe, it, expect, beforeEach } from 'vitest'
import {
  api,
  createProduct,
  createSupplier,
  createLocation,
  createTool,
  createWorkerEntity,
  resetDb,
  seedRoles,
  query,
  type Roles,
} from './helpers'
import { hashPassword } from '../src/auth'

let roles: Roles
let ids: { product: number; worker: number; supplier: number; location: number; tool: number; tx: number; item: number } = { product: 0, worker: 0, supplier: 0, location: 0, tool: 0, tx: 0, item: 0 }

beforeEach(async () => {
  await resetDb()
  roles = await seedRoles()
  const p = await createProduct({ quantity: 10 })
  const w = await createWorkerEntity()
  const s = await createSupplier()
  const l = await createLocation()
  const t = await createTool({ totalQuantity: 1 })
  const txRows = await query<{ id: number }>(`INSERT INTO "transaction" (type) VALUES ('in') RETURNING id`)
  const tx = txRows[0]
  const itemRows = await query<{ id: number }>(
    `INSERT INTO "TransactionItem" ("transactionId", "productId", "productName", delta)
     VALUES ($1, $2, $3, 2) RETURNING id`,
    [tx.id, p.id, p.name],
  )
  ids = { product: p.id, worker: w.id, supplier: s.id, location: l.id, tool: t.id, tx: tx.id, item: itemRows[0].id }
})

const auth = (t?: string) => (t ? { Authorization: `Bearer ${t}` } : {})

type Spec = {
  method: 'get' | 'post' | 'patch' | 'delete'
  path: () => string
  body?: () => unknown
  workerAllowed: boolean
}

// Workers can only do приход/расход and look at stock (+ the lookups the dashboard needs).
// Everything else is admin-only.
const specs: Spec[] = [
  // worker-allowed
  { method: 'get', path: () => '/api/me', workerAllowed: true },
  { method: 'get', path: () => '/api/stats', workerAllowed: true },
  { method: 'get', path: () => '/api/products', workerAllowed: true },
  { method: 'get', path: () => '/api/suppliers', workerAllowed: true },
  { method: 'get', path: () => '/api/locations', workerAllowed: true },
  { method: 'get', path: () => '/api/workers', workerAllowed: true },
  { method: 'get', path: () => '/api/transactions/recent', workerAllowed: true },
  { method: 'post', path: () => `/api/products/${ids.product}/adjust`, body: () => ({ type: 'in', delta: 1 }), workerAllowed: true },
  { method: 'post', path: () => '/api/transactions', body: () => ({ type: 'in', items: [{ productId: ids.product, delta: 1 }] }), workerAllowed: true },
  { method: 'post', path: () => '/api/transactions/bulk-adjust', body: () => ({ type: 'in', items: [{ productId: ids.product, delta: 1 }] }), workerAllowed: true },

  // admin-only
  { method: 'post', path: () => '/api/products', body: () => ({ name: 'newprod', unit: 'шт', quantity: 0 }), workerAllowed: false },
  { method: 'delete', path: () => `/api/products/${ids.product}`, workerAllowed: false },
  { method: 'patch', path: () => `/api/products/${ids.product}`, body: () => ({ unit: 'kg' }), workerAllowed: false },
  { method: 'get', path: () => '/api/search?q=a', workerAllowed: false },
  { method: 'get', path: () => '/api/tools', workerAllowed: false },
  { method: 'post', path: () => '/api/workers', body: () => ({ fullName: 'newworker' }), workerAllowed: false },
  { method: 'delete', path: () => `/api/workers/${ids.worker}`, workerAllowed: false },
  { method: 'patch', path: () => `/api/workers/${ids.worker}`, body: () => ({ fullName: 'updated' }), workerAllowed: false },
  { method: 'post', path: () => '/api/suppliers', body: () => ({ name: 'newsup', phone: '+7-900-000-0001' }), workerAllowed: false },
  { method: 'delete', path: () => `/api/suppliers/${ids.supplier}`, workerAllowed: false },
  { method: 'patch', path: () => `/api/suppliers/${ids.supplier}`, body: () => ({ phone: '+7-900-000-0001' }), workerAllowed: false },
  { method: 'post', path: () => '/api/locations', body: () => ({ name: 'newloc' }), workerAllowed: false },
  { method: 'delete', path: () => `/api/locations/${ids.location}`, workerAllowed: false },
  { method: 'patch', path: () => `/api/locations/${ids.location}`, body: () => ({ city: 'Moscow' }), workerAllowed: false },
  { method: 'get', path: () => '/api/transactions', workerAllowed: false },
  { method: 'patch', path: () => `/api/transactions/${ids.tx}`, body: () => ({ note: 'x' }), workerAllowed: false },
  { method: 'get', path: () => `/api/transactions/${ids.tx}/edits`, workerAllowed: false },
  { method: 'get', path: () => '/api/reports/inventory', workerAllowed: false },
  { method: 'get', path: () => '/api/reports/transactions', workerAllowed: false },
  { method: 'get', path: () => '/api/reports/top-products', workerAllowed: false },
  { method: 'get', path: () => '/api/reports/low-stock', workerAllowed: false },
  { method: 'get', path: () => '/api/reports/worker-performance', workerAllowed: false },
  { method: 'get', path: () => '/api/reports/consumption-forecast', workerAllowed: false },
  { method: 'get', path: () => '/api/reports/destination-stats', workerAllowed: false },
  { method: 'get', path: () => '/api/reports/supplier-stats', workerAllowed: false },
  { method: 'get', path: () => '/api/reports/export?type=inventory&format=csv', workerAllowed: false },
  { method: 'post', path: () => '/api/tools', body: () => ({ name: 'newtool' }), workerAllowed: false },
  { method: 'patch', path: () => `/api/tools/${ids.tool}`, body: () => ({ name: 'renamed' }), workerAllowed: false },
  { method: 'delete', path: () => `/api/tools/${ids.tool}`, workerAllowed: false },
  { method: 'post', path: () => `/api/workers/${ids.worker}/assignTool/${ids.tool}`, body: () => ({ quantity: 1 }), workerAllowed: false },
  { method: 'post', path: () => `/api/workers/${ids.worker}/unassignTool/${ids.tool}`, body: () => ({ quantity: 1 }), workerAllowed: false },
]

describe('authorization matrix', () => {
  for (const s of specs) {
    const label = `${s.method.toUpperCase()} ${s.path()}`

    it(`${label} - no token -> 401`, async () => {
      const r = await (api() as any)[s.method](s.path()).send(s.body?.() ?? {})
      expect(r.status).toBe(401)
    })

    if (s.workerAllowed) {
      it(`${label} - worker -> allowed`, async () => {
        const r = await (api() as any)[s.method](s.path()).set(auth(roles.workerToken)).send(s.body?.() ?? {})
        expect(r.status).not.toBe(401)
        expect(r.status).not.toBe(403)
      })
    } else {
      it(`${label} - worker -> 403`, async () => {
        const r = await (api() as any)[s.method](s.path()).set(auth(roles.workerToken)).send(s.body?.() ?? {})
        expect(r.status).toBe(403)
      })
    }

    it(`${label} - admin -> allowed`, async () => {
      const r = await (api() as any)[s.method](s.path()).set(auth(roles.adminToken)).send(s.body?.() ?? {})
      expect(r.status).not.toBe(401)
      expect(r.status).not.toBe(403)
    })
  }

  it('GET /api/workers - worker gets a minimal lookup list, admin gets full records', async () => {
    await api().post(`/api/workers/${ids.worker}/assignTool/${ids.tool}`).set(auth(roles.adminToken)).send({ quantity: 1 })

    const workerRes = await api().get('/api/workers').set(auth(roles.workerToken))
    expect(workerRes.status).toBe(200)
    expect(workerRes.body).toHaveLength(1)
    expect(Object.keys(workerRes.body[0]).sort()).toEqual(['fullName', 'id'])

    const adminRes = await api().get('/api/workers').set(auth(roles.adminToken))
    expect(adminRes.status).toBe(200)
    expect(adminRes.body[0].assignments).toHaveLength(1)
    expect(adminRes.body[0].assignments[0].tool.id).toBe(ids.tool)
  })

  it('POST inventory routes - worker denied when permissions["inventory:transact"] === false', async () => {
    await query(`UPDATE "User" SET permissions = '{"inventory:transact": false}'::jsonb WHERE id = $1`, [roles.worker.id])
    const adjust = await api().post(`/api/products/${ids.product}/adjust`).set(auth(roles.workerToken)).send({ type: 'in', delta: 1 })
    expect(adjust.status).toBe(403)
    const tx = await api().post('/api/transactions').set(auth(roles.workerToken)).send({ type: 'in', items: [{ productId: ids.product, delta: 1 }] })
    expect(tx.status).toBe(403)
    const bulk = await api().post('/api/transactions/bulk-adjust').set(auth(roles.workerToken)).send({ type: 'in', items: [{ productId: ids.product, delta: 1 }] })
    expect(bulk.status).toBe(403)
  })

  it('worker can still do приход/расход and sees updated stock', async () => {
    const before = await api().get('/api/products').set(auth(roles.workerToken))
    expect(before.body.items.find((p: any) => p.id === ids.product).quantity).toBe(10)

    const out = await api().post(`/api/products/${ids.product}/adjust`).set(auth(roles.workerToken)).send({ type: 'out', delta: 4 })
    expect(out.status).toBe(200)

    const after = await api().get('/api/products').set(auth(roles.workerToken))
    expect(after.body.items.find((p: any) => p.id === ids.product).quantity).toBe(6)
  })

  it('POST /api/login - public, returns a token for valid credentials', async () => {
    const hash = await hashPassword('secret')
    await query(`INSERT INTO "User" (username, "passwordHash", role) VALUES ('loginuser', $1, 'worker')`, [hash])
    const r = await api().post('/api/login').send({ username: 'loginuser', password: 'secret' })
    expect(r.status).toBe(200)
    expect(r.body.token).toBeTruthy()
  })
})
