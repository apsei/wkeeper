import { describe, it, expect, beforeEach } from 'vitest'
import {
  api,
  createLocation,
  createProduct,
  createSupplier,
  createTool,
  createWorkerEntity,
  resetDb,
  seedRoles,
  type Roles,
} from './helpers'

let roles: Roles
let ids: { product: number; worker: number; supplier: number; location: number; tool: number }

beforeEach(async () => {
  await resetDb()
  roles = await seedRoles()
  const p = await createProduct()
  const w = await createWorkerEntity()
  const s = await createSupplier()
  const l = await createLocation()
  const t = await createTool()
  ids = { product: p.id, worker: w.id, supplier: s.id, location: l.id, tool: t.id }
})

const at = () => roles.adminToken
const auth = (t: string) => ({ Authorization: `Bearer ${t}` })
let n = 0
const uniq = (p: string) => `${p}-${Date.now()}-${n++}`

type Case = { name: string; method: 'post' | 'patch' | 'delete' | 'get'; path: () => string; body?: () => any; statuses: number[] }

const cases: Case[] = [
  { name: 'products: missing name', method: 'post', path: () => '/api/products', body: () => ({ unit: 'шт', quantity: 1 }), statuses: [400] },
  { name: 'products: whitespace name', method: 'post', path: () => '/api/products', body: () => ({ name: '   ', unit: 'шт', quantity: 1 }), statuses: [400] },
  { name: 'products: negative quantity', method: 'post', path: () => '/api/products', body: () => ({ name: uniq('neg'), unit: 'шт', quantity: -5 }), statuses: [400] },
  { name: 'products: huge quantity', method: 'post', path: () => '/api/products', body: () => ({ name: uniq('huge'), unit: 'шт', quantity: 999999 }), statuses: [400] },
  { name: 'products: NaN quantity (string)', method: 'post', path: () => '/api/products', body: () => ({ name: uniq('nan'), unit: 'шт', quantity: 'abc' }), statuses: [400] },
  { name: 'products: fractional quantity', method: 'post', path: () => '/api/products', body: () => ({ name: uniq('frac'), unit: 'шт', quantity: 1.5 }), statuses: [400] },
  { name: 'adjust: missing type', method: 'post', path: () => `/api/products/${ids.product}/adjust`, body: () => ({ delta: 1 }), statuses: [400] },
  { name: 'adjust: invalid type', method: 'post', path: () => `/api/products/${ids.product}/adjust`, body: () => ({ type: 'sideways', delta: 1 }), statuses: [400] },
  { name: 'adjust: negative delta', method: 'post', path: () => `/api/products/${ids.product}/adjust`, body: () => ({ type: 'in', delta: -1 }), statuses: [400] },
  { name: 'adjust: zero delta', method: 'post', path: () => `/api/products/${ids.product}/adjust`, body: () => ({ type: 'in', delta: 0 }), statuses: [400] },
  { name: 'adjust: NaN delta', method: 'post', path: () => `/api/products/${ids.product}/adjust`, body: () => ({ type: 'in', delta: 'abc' }), statuses: [400] },
  { name: 'adjust: missing delta', method: 'post', path: () => `/api/products/${ids.product}/adjust`, body: () => ({ type: 'in' }), statuses: [400] },
  { name: 'adjust: invalid date', method: 'post', path: () => `/api/products/${ids.product}/adjust`, body: () => ({ type: 'in', delta: 1, date: 'not-a-date' }), statuses: [400] },
  { name: 'adjust: nonexistent product', method: 'post', path: () => '/api/products/99999999/adjust', body: () => ({ type: 'in', delta: 1 }), statuses: [404] },
  { name: 'adjust: nonexistent supplier', method: 'post', path: () => `/api/products/${ids.product}/adjust`, body: () => ({ type: 'in', delta: 1, supplierId: 99999999 }), statuses: [404] },
  { name: 'adjust: nonexistent worker', method: 'post', path: () => `/api/products/${ids.product}/adjust`, body: () => ({ type: 'out', delta: 1, workerId: 99999999 }), statuses: [404] },
  { name: 'transactions: missing items', method: 'post', path: () => '/api/transactions', body: () => ({ type: 'in' }), statuses: [400] },
  { name: 'transactions: empty items', method: 'post', path: () => '/api/transactions', body: () => ({ type: 'in', items: [] }), statuses: [400] },
  { name: 'transactions: invalid type', method: 'post', path: () => '/api/transactions', body: () => ({ type: 'x', items: [{ productId: ids.product, delta: 1 }] }), statuses: [400] },
  { name: 'transactions: NaN productId', method: 'post', path: () => '/api/transactions', body: () => ({ type: 'in', items: [{ productId: 'abc', delta: 1 }] }), statuses: [400] },
  { name: 'transactions: negative delta', method: 'post', path: () => '/api/transactions', body: () => ({ type: 'in', items: [{ productId: ids.product, delta: -2 }] }), statuses: [400] },
  { name: 'transactions: nonexistent product', method: 'post', path: () => '/api/transactions', body: () => ({ type: 'in', items: [{ productId: 99999999, delta: 1 }] }), statuses: [404] },
  { name: 'transactions: huge delta exceeds max', method: 'post', path: () => '/api/transactions', body: () => ({ type: 'in', items: [{ productId: ids.product, delta: 999999 }] }), statuses: [400] },
  { name: 'transactions: invalid date', method: 'post', path: () => '/api/transactions', body: () => ({ type: 'in', items: [{ productId: ids.product, delta: 1 }], date: 'nope' }), statuses: [400] },
  { name: 'bulk: missing items', method: 'post', path: () => '/api/transactions/bulk-adjust', body: () => ({ type: 'in' }), statuses: [400] },
  { name: 'bulk: negative delta', method: 'post', path: () => '/api/transactions/bulk-adjust', body: () => ({ type: 'in', items: [{ productId: ids.product, delta: -1 }] }), statuses: [400] },
  { name: 'bulk: NaN productId', method: 'post', path: () => '/api/transactions/bulk-adjust', body: () => ({ type: 'in', items: [{ productId: 'x', delta: 1 }] }), statuses: [400] },
  { name: 'suppliers: missing name', method: 'post', path: () => '/api/suppliers', body: () => ({ phone: '+7-900-000-0001' }), statuses: [400] },
  { name: 'suppliers: missing phone+email', method: 'post', path: () => '/api/suppliers', body: () => ({ name: uniq('sup') }), statuses: [400] },
  { name: 'suppliers: invalid phone', method: 'post', path: () => '/api/suppliers', body: () => ({ name: uniq('sup'), phone: '123' }), statuses: [400] },
  { name: 'suppliers: invalid email', method: 'post', path: () => '/api/suppliers', body: () => ({ name: uniq('sup'), email: 'not-an-email' }), statuses: [400] },
  { name: 'suppliers PATCH: empty name', method: 'patch', path: () => `/api/suppliers/${ids.supplier}`, body: () => ({ name: '   ' }), statuses: [400] },
  { name: 'suppliers PATCH: invalid phone', method: 'patch', path: () => `/api/suppliers/${ids.supplier}`, body: () => ({ phone: '123' }), statuses: [400] },
  { name: 'suppliers PATCH: nonexistent', method: 'patch', path: () => '/api/suppliers/99999999', body: () => ({ phone: '+7-900-000-0001' }), statuses: [404] },
  { name: 'suppliers DELETE: nonexistent', method: 'delete', path: () => '/api/suppliers/99999999', statuses: [404] },
  { name: 'locations: missing name', method: 'post', path: () => '/api/locations', body: () => ({ city: 'x' }), statuses: [400] },
  { name: 'locations PATCH: empty name', method: 'patch', path: () => `/api/locations/${ids.location}`, body: () => ({ name: '  ' }), statuses: [400] },
  { name: 'locations PATCH: nonexistent', method: 'patch', path: () => '/api/locations/99999999', body: () => ({ city: 'x' }), statuses: [404] },
  { name: 'locations GET: showDeleted+search does not crash', method: 'get', path: () => '/api/locations?showDeleted=true&search=x', statuses: [200] },
  { name: 'locations GET: invalid sortDir falls back to asc', method: 'get', path: () => '/api/locations?sortDir=sideways', statuses: [200] },
  { name: 'locations GET: unknown sort field falls back to id', method: 'get', path: () => '/api/locations?sort=deleted', statuses: [200] },
  { name: 'tools: missing name', method: 'post', path: () => '/api/tools', body: () => ({ totalQuantity: 1 }), statuses: [400] },
  { name: 'tools: totalQuantity < 1', method: 'post', path: () => '/api/tools', body: () => ({ name: uniq('tool'), totalQuantity: 0 }), statuses: [400] },
  { name: 'tools: fractional totalQuantity', method: 'post', path: () => '/api/tools', body: () => ({ name: uniq('tool'), totalQuantity: 1.5 }), statuses: [400] },
  { name: 'tools PATCH: totalQuantity < 1', method: 'patch', path: () => `/api/tools/${ids.tool}`, body: () => ({ name: 'z', totalQuantity: 0 }), statuses: [400] },
  { name: 'tools PATCH: nonexistent', method: 'patch', path: () => '/api/tools/99999999', body: () => ({ name: 'z' }), statuses: [404] },
  { name: 'tools DELETE: nonexistent', method: 'delete', path: () => '/api/tools/99999999', statuses: [404] },
  { name: 'assignTool: quantity 0', method: 'post', path: () => `/api/workers/${ids.worker}/assignTool/${ids.tool}`, body: () => ({ quantity: 0 }), statuses: [400] },
  { name: 'assignTool: fractional quantity', method: 'post', path: () => `/api/workers/${ids.worker}/assignTool/${ids.tool}`, body: () => ({ quantity: 1.5 }), statuses: [400] },
  { name: 'assignTool: NaN quantity', method: 'post', path: () => `/api/workers/${ids.worker}/assignTool/${ids.tool}`, body: () => ({ quantity: 'abc' }), statuses: [400] },
  { name: 'unassignTool: quantity 0 is not treated as full return', method: 'post', path: () => `/api/workers/${ids.worker}/unassignTool/${ids.tool}`, body: () => ({ quantity: 0 }), statuses: [400] },
  { name: 'product PATCH: nonexistent', method: 'patch', path: () => '/api/products/99999999', body: () => ({ unit: 'kg' }), statuses: [404] },
  { name: 'product PATCH: empty name', method: 'patch', path: () => `/api/products/${ids.product}`, body: () => ({ name: '  ' }), statuses: [400] },
  { name: 'product DELETE: nonexistent', method: 'delete', path: () => '/api/products/99999999', statuses: [404] },
  { name: 'worker PATCH: empty fullName', method: 'patch', path: () => `/api/workers/${ids.worker}`, body: () => ({ fullName: '  ' }), statuses: [400] },
  { name: 'worker PATCH: nonexistent', method: 'patch', path: () => '/api/workers/99999999', body: () => ({ fullName: 'x' }), statuses: [404] },
  { name: 'worker DELETE: nonexistent', method: 'delete', path: () => '/api/workers/99999999', statuses: [404] },
  { name: 'note PATCH: non-string note', method: 'patch', path: () => '/api/transactions/1', body: () => ({ note: { x: 1 } }), statuses: [400] },
  { name: 'note PATCH: nonexistent transaction', method: 'patch', path: () => '/api/transactions/99999999', body: () => ({ note: 'x' }), statuses: [404] },
  { name: 'report: invalid from date', method: 'get', path: () => '/api/reports/transactions?from=not-a-date', statuses: [400] },
  { name: 'report: invalid top-products limit', method: 'get', path: () => '/api/reports/top-products?limit=-5', statuses: [400] },
  { name: 'report: invalid forecast days', method: 'get', path: () => '/api/reports/consumption-forecast?days=0', statuses: [400] },
  { name: 'report export: unknown type', method: 'get', path: () => '/api/reports/export?type=nope&format=csv', statuses: [400] },
  { name: 'report export: unknown format', method: 'get', path: () => '/api/reports/export?type=top-products&format=pdf', statuses: [400] },
]

describe('input validation + error handling (malformed input is rejected with 4xx JSON)', () => {
  for (const c of cases) {
    it(c.name, async () => {
      const r = await (api() as any)[c.method](c.path()).set(auth(at())).send(c.body ? c.body() : {})
      expect(c.statuses).toContain(r.status)
      if (r.status >= 400) expect(r.body).toHaveProperty('error')
    })
  }

  it('non-JSON POST body does not crash the server (400)', async () => {
    const r = await api().post('/api/login').set('Content-Type', 'text/plain').send('username=x')
    expect(r.status).toBe(400)
  })

  it('malformed JSON body returns 400 JSON', async () => {
    const r = await api().post('/api/login').set('Content-Type', 'application/json').send('{"username":')
    expect(r.status).toBe(400)
    expect(r.body).toHaveProperty('error')
  })

  it('unknown API route returns 404 JSON', async () => {
    const r = await api().delete('/api/transactions/1').set(auth(at()))
    expect(r.status).toBe(404)
    expect(r.body.error).toBe('not found')
  })
})
