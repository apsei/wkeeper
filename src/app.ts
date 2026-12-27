import express from 'express'
import type { NextFunction, Request, Response } from 'express'
import path from 'path'
import cors from 'cors'
import { apiAuth, attachDbUser } from './middleware/auth'
import { CORS_ORIGINS } from './config'
import { AppError } from './errors'

import { authRouter } from './routes/auth'
import { searchStatsRouter } from './routes/search-stats'
import { productsRouter } from './routes/products'
import { suppliersRouter } from './routes/suppliers'
import { locationsRouter } from './routes/locations'
import { workersRouter } from './routes/workers'
import { toolsRouter } from './routes/tools'
import { transactionsRouter } from './routes/transactions'
import { reportsRouter } from './routes/reports'

export const app = express()

// Cross-origin browser access is opt-in via CORS_ORIGINS (comma separated).
// The bundled frontend is served from the same origin and needs no CORS headers.
if (CORS_ORIGINS.length > 0) {
  app.use(cors({ origin: CORS_ORIGINS }))
}
app.use(express.json())

app.use(express.static(path.join(__dirname, '..', 'frontend')))
app.use('/fonts', express.static(path.join(__dirname, '..', 'fonts'), { maxAge: '30d' }))

// API chain: verify JWT -> load DB user (role/permissions) -> routes.
app.use('/api', apiAuth)
app.use('/api', attachDbUser)

app.use(authRouter)
app.use(searchStatsRouter)
app.use(productsRouter)
app.use(suppliersRouter)
app.use(locationsRouter)
app.use(workersRouter)
app.use(toolsRouter)
app.use(transactionsRouter)
app.use(reportsRouter)

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'not found' })
})

// Central error handler: every thrown/rejected error ends up here as JSON.
function errorHandler(err: unknown, _req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) return next(err)

  if (err instanceof AppError) {
    res.status(err.status).json({ error: err.message })
    return
  }

  const e = err as { type?: string; code?: string; message?: string }
  if (e?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'invalid JSON body' })
    return
  }
  if (e?.code === '23505') {
    res.status(409).json({ error: 'record already exists' })
    return
  }
  if (e?.code === '23503') {
    res.status(400).json({ error: 'referenced record not found' })
    return
  }
  if (e?.code === '23514' || e?.code === '22P02' || e?.code === '22003') {
    res.status(400).json({ error: 'invalid input' })
    return
  }

  console.error(err)
  res.status(500).json({ error: 'internal error' })
}

app.use(errorHandler)
