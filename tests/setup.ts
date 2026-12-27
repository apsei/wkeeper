import * as dotenv from 'dotenv'
dotenv.config()
import { getTestDatabaseUrl } from './guard'

// Runs in each worker before any test file is imported. It must NOT statically
// import the app or db here, otherwise the pool would be created before DATABASE_URL is set.
process.env.DATABASE_URL = getTestDatabaseUrl()
if (!process.env.JWT_SECRET) process.env.JWT_SECRET = 'wk-test-secret'
