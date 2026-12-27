import { Pool, PoolClient, types } from 'pg'
import type { QueryResultRow } from 'pg'

// All timestamp(3) columns store UTC wall-clock values (the contract Prisma used).
// node-postgres parses `timestamp without time zone` in the server's local timezone by
// default, which would shift dates by the server offset. Parse them as UTC instead and
// always pass ISO-UTC strings / DB-side UTC expressions when writing.
types.setTypeParser(1114, (value: string) => new Date(value.replace(' ', 'T') + 'Z'))

export const dbMetrics = { queries: 0 }

let pool: Pool | null = null

function getPool(): Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL
    if (!connectionString) throw new Error('DATABASE_URL environment variable is required')
    pool = new Pool({ connectionString, allowExitOnIdle: true, max: 20 })
  }
  return pool
}

/** SQL expression for "now" as a UTC wall-clock timestamp (matches timestamp(3) columns). */
export const NOW_UTC = `(now() AT TIME ZONE 'UTC')`

/** Convert a JS Date to the string form stored in timestamp(3) columns (UTC wall clock). */
export function toDbTimestamp(date: Date): string {
  return date.toISOString().replace('T', ' ').replace('Z', '')
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  dbMetrics.queries++
  const result = await getPool().query<T>(text, params as never[])
  return result.rows
}

export async function one<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await query<T>(text, params)
  return rows[0] ?? null
}

export async function tx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    try {
      await client.query('ROLLBACK')
    } catch {
      // ignore rollback errors, surface the original one
    }
    throw err
  } finally {
    client.release()
  }
}

export async function closeDb(): Promise<void> {
  if (pool) {
    const current = pool
    pool = null
    await current.end()
  }
}
