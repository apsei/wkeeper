import * as jwt from 'jsonwebtoken'
import * as bcrypt from 'bcryptjs'
import { JWT_SECRET } from './config'

const SALT_ROUNDS = 10

export interface TokenPayload {
  id: number
  username: string
  role?: string
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS)
}

export async function comparePassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash)
}

export function generateToken(userId: number, username: string, role: string = 'worker'): string {
  return jwt.sign({ id: userId, username, role }, JWT_SECRET, {
    expiresIn: '24h',
    algorithm: 'HS256',
  })
}

export function verifyToken(token?: string | null): TokenPayload | null {
  try {
    if (!token) return null
    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] })
    if (typeof decoded !== 'object' || decoded === null) return null
    const payload = decoded as jwt.JwtPayload
    if (typeof payload.id !== 'number' || typeof payload.username !== 'string') return null
    return { id: payload.id, username: payload.username, role: payload.role }
  } catch {
    return null
  }
}
