import * as fs from 'fs'
import * as path from 'path'
import * as dotenv from 'dotenv'
import { Client } from 'pg'

const MIGRATIONS_DIR = path.join(__dirname, '..', '..', 'db', 'migrations')

/**
 * Applies every not-yet-applied `.sql` file from db/migrations in name order.
 * Also used by the test global setup with an explicit URL.
 */
export async function migrate(connectionString: string): Promise<string[]> {
  const client = new Client({ connectionString })
  await client.connect()
  const applied: string[] = []
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `)
    const existing = await client.query<{ version: string }>('SELECT version FROM schema_migrations')
    const done = new Set(existing.rows.map((r) => r.version))
    const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()

    for (const file of files) {
      if (done.has(file)) continue
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
      try {
        await client.query('BEGIN')
        await client.query(sql)
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file])
        await client.query('COMMIT')
        applied.push(file)
      } catch (err) {
        await client.query('ROLLBACK')
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`)
      }
    }
  } finally {
    await client.end()
  }
  return applied
}

if (require.main === module) {
  dotenv.config()
  const url = process.env.DATABASE_URL
  if (!url || !url.trim()) {
    console.error('DATABASE_URL environment variable is required')
    process.exit(1)
  }
  migrate(url)
    .then((applied) => {
      console.log(applied.length ? `applied: ${applied.join(', ')}` : 'database is up to date')
    })
    .catch((err) => {
      console.error(err)
      process.exit(1)
    })
}
