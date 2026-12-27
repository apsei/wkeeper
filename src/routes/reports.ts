import { Router } from 'express'
import type { Request, Response } from 'express'
import {
  getInventoryStatus,
  getTransactionSummary,
  getTopProducts,
  getLowStock,
  getWorkerPerformance,
  getConsumptionForecast,
  getDestinationStats,
  getSupplierStats,
  getEntityReport,
  isEntityType,
} from '../services/reports'
import { buildExportTable, isExportType, renderCsv, renderXlsx } from '../services/export'
import { asyncHandler, badRequest } from '../errors'
import { requireAdmin } from '../middleware/auth'
import { optionalIntQuery, parseDate } from '../lib/validate'

const router = Router()

// Reports and exports are admin-only.
router.use('/api/reports', requireAdmin)

function range(req: Request): { from?: Date; to?: Date } {
  return {
    from: parseDate(req.query.from, 'from'),
    to: parseDate(req.query.to, 'to'),
  }
}

router.get('/api/reports/inventory', asyncHandler(async (_req: Request, res: Response) => {
  res.json(await getInventoryStatus())
}))

router.get('/api/reports/transactions', asyncHandler(async (req: Request, res: Response) => {
  const { from, to } = range(req)
  res.json(await getTransactionSummary(from, to))
}))

router.get('/api/reports/top-products', asyncHandler(async (req: Request, res: Response) => {
  const { from, to } = range(req)
  const limit = optionalIntQuery(req.query.limit, 'limit', 1, 500) ?? 20
  res.json(await getTopProducts(from, to, limit))
}))

router.get('/api/reports/low-stock', asyncHandler(async (req: Request, res: Response) => {
  const threshold = optionalIntQuery(req.query.threshold, 'threshold', 0, 1_000_000) ?? 10
  res.json(await getLowStock(threshold))
}))

router.get('/api/reports/worker-performance', asyncHandler(async (req: Request, res: Response) => {
  const { from, to } = range(req)
  res.json(await getWorkerPerformance(from, to))
}))

router.get('/api/reports/consumption-forecast', asyncHandler(async (req: Request, res: Response) => {
  const days = optionalIntQuery(req.query.days, 'days', 1, 365) ?? 30
  res.json(await getConsumptionForecast(days))
}))

router.get('/api/reports/destination-stats', asyncHandler(async (req: Request, res: Response) => {
  const { from, to } = range(req)
  res.json(await getDestinationStats(from, to))
}))

router.get('/api/reports/supplier-stats', asyncHandler(async (req: Request, res: Response) => {
  const { from, to } = range(req)
  res.json(await getSupplierStats(from, to))
}))

// Full report for one entity (product / worker / supplier / destination), including deleted ones.
router.get('/api/reports/entity', asyncHandler(async (req: Request, res: Response) => {
  const entityType = String(req.query.entityType || '')
  if (!isEntityType(entityType)) {
    throw badRequest('entityType must be one of product|worker|supplier|destination')
  }
  const entityId = optionalIntQuery(req.query.entityId, 'entityId', 1, 2_147_483_647)
  if (entityId === undefined) throw badRequest('entityId is required')
  const { from, to } = range(req)
  res.json(await getEntityReport(entityType, entityId, from, to))
}))

function contentDispositionHeader(filename: string): string {
  const map: Record<string, string> = {
    'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e', 'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'y',
    'к': 'k', 'л': 'l', 'м': 'm', 'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u', 'ф': 'f',
    'х': 'h', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'shch', 'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya',
  }

  function translit(s: string): string {
    return s
      .split('')
      .map((ch) => {
        if (ch.charCodeAt(0) < 128) return ch
        const lower = ch.toLowerCase()
        if (map[lower] !== undefined) {
          const out = map[lower]
          return ch === lower ? out : out.charAt(0).toUpperCase() + out.slice(1)
        }
        return '_'
      })
      .join('')
      .replace(/[^\w\-.() ]+/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '')
  }

  const fallback = translit(filename) || 'report'
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}

router.get('/api/reports/export', asyncHandler(async (req: Request, res: Response) => {
  const type = String(req.query.type || '')
  if (!isExportType(type)) throw badRequest('unknown export type')

  const format = String(req.query.format ?? 'excel').toLowerCase()
  if (!['csv', 'excel', 'xls', 'xlsx'].includes(format)) throw badRequest('unknown format')

  const { from, to } = range(req)
  const extra = {
    limit: optionalIntQuery(req.query.limit, 'limit', 1, 1000),
    threshold: optionalIntQuery(req.query.threshold, 'threshold', 0, 1_000_000),
    days: optionalIntQuery(req.query.days, 'days', 1, 365),
    entityType: typeof req.query.entityType === 'string' ? req.query.entityType : undefined,
    entityId: optionalIntQuery(req.query.entityId, 'entityId', 1, 2_147_483_647),
  }

  const table = await buildExportTable(type, from, to, extra)

  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition')

  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', contentDispositionHeader(table.filename))
    return res.send(renderCsv(table))
  }

  const buffer = await renderXlsx(table)
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', contentDispositionHeader(table.filename.replace(/\.csv$/i, '.xlsx')))
  res.setHeader('Content-Length', String(buffer.length))
  res.end(buffer)
}))

export { router as reportsRouter }
