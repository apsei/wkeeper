import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { api, resetDb, seedRoles, query, type Roles } from './helpers'
import { generateToken, hashPassword } from '../src/auth'

let roles: Roles
beforeEach(async () => {
  await resetDb()
  roles = await seedRoles()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
  vi.restoreAllMocks()
})

const auth = (t?: string) => (t ? { Authorization: `Bearer ${t}` } : {})

describe('security', () => {
  it('login rate limiting (H2): repeated failed logins are throttled with 429', async () => {
    const hash = await hashPassword('secret')
    await query(`INSERT INTO "User" (username, "passwordHash", role) VALUES ('ratelimited', $1, 'worker')`, [hash])
    for (let i = 0; i < 10; i++) {
      const r = await api().post('/api/login').send({ username: 'ratelimited', password: 'wrong' })
      expect(r.status).toBe(401)
    }
    const blocked = await api().post('/api/login').send({ username: 'ratelimited', password: 'wrong' })
    expect(blocked.status).toBe(429)

    // throttling is per username, other accounts are unaffected
    const other = await api().post('/api/login').send({ username: 'admin', password: 'whatever' })
    expect(other.status).toBe(401)
  })

  it('hardcoded superuser bypass (M8): a worker named axelerator is not an admin', async () => {
    const rows = await query<{ id: number; username: string; role: string }>(
      `INSERT INTO "User" (username, "passwordHash", role) VALUES ('axelerator', 'x', 'worker') RETURNING id, username, role`,
    )
    const token = generateToken(rows[0].id, rows[0].username, rows[0].role)
    const r = await api().post('/api/workers').set(auth(token)).send({ fullName: 'should-not-be-created' })
    expect(r.status).toBe(403)
  })

  it('missing JWT_SECRET (C2): config refuses to start instead of using a hardcoded fallback', async () => {
    vi.resetModules()
    vi.stubEnv('JWT_SECRET', '')
    await expect(import('../src/config')).rejects.toThrow(/JWT_SECRET/)
  })

  it('a token forged with the old hardcoded fallback secret is rejected', async () => {
    vi.resetModules()
    vi.stubEnv('JWT_SECRET', 'real-secret-for-this-test')
    const jwt = await import('jsonwebtoken')
    const freshAuth = await import('../src/auth')
    const forged = jwt.sign({ id: 1, username: 'admin', role: 'admin' }, 'your-super-secret-key-that-is-long')
    expect(freshAuth.verifyToken(forged)).toBeNull()
    const genuine = jwt.sign({ id: 1, username: 'admin', role: 'admin' }, 'real-secret-for-this-test')
    expect(freshAuth.verifyToken(genuine)).toMatchObject({ id: 1, username: 'admin' })
  })

  it('CORS restriction (M7): cross-origin requests are not answered with a wildcard', async () => {
    const r = await api()
      .options('/api/stats')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'GET')
    expect(r.headers['access-control-allow-origin']).not.toBe('*')
    expect(r.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('auth errors: missing token and invalid token are both 401 JSON', async () => {
    const missing = await api().get('/api/stats')
    expect(missing.status).toBe(401)
    const invalid = await api().get('/api/stats').set(auth('not-a-jwt'))
    expect(invalid.status).toBe(401)
    const wrongScheme = await api().get('/api/stats').set({ Authorization: 'Basic abc' })
    expect(wrongScheme.status).toBe(401)
  })

  it('token role claim is ignored: worker token claiming admin is still a worker', async () => {
    const forgedWorker = generateToken(roles.worker.id, roles.worker.username, 'admin')
    const r = await api().get('/api/tools').set(auth(forgedWorker))
    expect(r.status).toBe(403)
  })
})
