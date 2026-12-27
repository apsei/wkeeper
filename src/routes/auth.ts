import { Router } from 'express'
import type { Request, Response } from 'express'
import { comparePassword, generateToken } from '../auth'
import { one } from '../db'
import { asyncHandler } from '../errors'
import { asBody } from '../lib/validate'

const router = Router()

const LOGIN_WINDOW_MS = 15 * 60 * 1000
const LOGIN_MAX_FAILURES = 10
const LOGIN_MAX_KEYS = 10_000
const failures = new Map<string, { count: number; firstAt: number }>()

function isThrottled(key: string, now: number): boolean {
  const entry = failures.get(key)
  if (!entry) return false
  if (now - entry.firstAt > LOGIN_WINDOW_MS) {
    failures.delete(key)
    return false
  }
  return entry.count >= LOGIN_MAX_FAILURES
}

function recordFailure(key: string, now: number): void {
  const entry = failures.get(key)
  if (!entry || now - entry.firstAt > LOGIN_WINDOW_MS) {
    if (failures.size >= LOGIN_MAX_KEYS) failures.clear()
    failures.set(key, { count: 1, firstAt: now })
  } else {
    entry.count++
  }
}

router.post('/api/login', asyncHandler(async (req: Request, res: Response) => {
  const { username, password } = asBody(req.body)
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return res.status(400).json({ error: 'username and password required' })
  }

  const key = `${req.ip}|${username}`
  const now = Date.now()
  if (isThrottled(key, now)) {
    return res.status(429).json({ error: 'too many login attempts, try again later' })
  }

  const user = await one<{ id: number; username: string; passwordHash: string; role: string }>(
    'SELECT id, username, "passwordHash", role FROM "User" WHERE username = $1',
    [username],
  )
  if (!user || !(await comparePassword(password, user.passwordHash))) {
    recordFailure(key, now)
    return res.status(401).json({ error: 'invalid credentials' })
  }

  failures.delete(key)
  const token = generateToken(user.id, user.username, user.role)
  res.json({ token })
}))

router.get('/api/me', (req: Request, res: Response) => {
  const user = req.dbUser
  if (!user) return res.status(401).json({ error: 'unauthorized' })
  res.json({
    id: user.id,
    username: user.username,
    role: user.role,
    permissions: user.permissions,
  })
})

export { router as authRouter }
