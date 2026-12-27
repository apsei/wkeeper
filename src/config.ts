import * as dotenv from 'dotenv'

// Loaded once here so every entry point (server, seed, migrations, tests) sees the same env.
dotenv.config()

function required(name: string): string {
  const value = process.env[name]
  if (!value || !value.trim()) {
    throw new Error(`${name} environment variable is required`)
  }
  return value.trim()
}

export const JWT_SECRET = required('JWT_SECRET')
export const DATABASE_URL = required('DATABASE_URL')
export const PORT = Number(process.env.PORT ?? 3000)

// Comma-separated list of allowed browser origins. Empty = no cross-origin access
// (same-origin frontend needs no CORS headers at all).
export const CORS_ORIGINS = (process.env.CORS_ORIGINS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
