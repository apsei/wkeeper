import type { NextFunction, Request, Response } from 'express'
import { verifyToken } from '../auth'
import type { TokenPayload } from '../auth'
import { one } from '../db'

export interface DbUser {
  id: number
  username: string
  passwordHash: string
  role: string
  permissions: Record<string, unknown>
  createdAt: Date
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: TokenPayload
      dbUser?: DbUser
    }
  }
}

/**
 * Mounted at /api. Verifies the Bearer token for every route except POST /api/login.
 * The token only identifies the user; the role is always read from the database
 * (attachDbUser) so a stale/forged role claim has no effect.
 */
export function apiAuth(req: Request, res: Response, next: NextFunction): void {
  if (req.path === '/login') return next()

  const header = req.headers.authorization
  const [scheme, token] = typeof header === 'string' ? header.split(' ') : []
  if (scheme !== 'Bearer' || !token) {
    res.status(401).json({ error: 'unauthorized' })
    return
  }

  const payload = verifyToken(token)
  if (!payload) {
    res.status(401).json({ error: 'invalid token' })
    return
  }

  req.authUser = payload
  next()
}

/** Loads the database user once per request; every route below can rely on req.dbUser. */
export async function attachDbUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.authUser) return next() // public route (login)
    const user = await one<DbUser>(
      `SELECT id, username, "passwordHash", role, permissions, "createdAt"
         FROM "User" WHERE id = $1`,
      [req.authUser.id],
    )
    if (!user) {
      res.status(401).json({ error: 'unauthorized' })
      return
    }
    req.dbUser = user
    next()
  } catch (err) {
    next(err)
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.dbUser?.role !== 'admin') {
    res.status(403).json({ error: 'Forbidden: insufficient role' })
    return
  }
  next()
}

/**
 * Inventory writes (приход/расход): admins always, workers unless explicitly denied
 * via permissions["inventory:transact"] === false. Any other role is rejected.
 */
export function requireInventoryWrite(req: Request, res: Response, next: NextFunction): void {
  const user = req.dbUser
  if (!user) {
    res.status(403).json({ error: 'Forbidden: insufficient role' })
    return
  }
  if (user.role === 'admin') return next()
  if (user.role === 'worker') {
    const perms =
      user.permissions && typeof user.permissions === 'object' ? user.permissions : {}
    if (perms['inventory:transact'] === false) {
      res.status(403).json({ error: 'Forbidden: permission denied' })
      return
    }
    return next()
  }
  res.status(403).json({ error: 'Forbidden: insufficient role' })
}
