import * as dotenv from 'dotenv'
dotenv.config()
import { getTestDatabaseUrl } from './guard'
import { migrate } from '../src/db/migrate'

// Applies the SQL migrations to the test database only (never any other database).
// The `*_test` DB must already exist.
export default async function globalSetup() {
  const url = getTestDatabaseUrl()
  process.env.DATABASE_URL = url
  await migrate(url)
}
