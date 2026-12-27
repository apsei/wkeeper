import * as ExcelJS from 'exceljs'
import { query, toDbTimestamp } from '../db'
import { startOfDay, endOfDay } from '../dateUtils'
import { badRequest } from '../errors'
import {
  getTopProducts,
  getLowStock,
  getWorkerPerformance,
  getConsumptionForecast,
  getDestinationStats,
  getSupplierStats,
  getEntityTitle,
  getEntityTransactions,
  isEntityType,
  type EntityType,
} from './reports'

export const EXPORT_TYPES = [
  'top-products',
  'low-stock',
  'worker-performance',
  'consumption-forecast',
  'destination-stats',
  'supplier-stats',
  'transactions',
  'entity',
] as const

export type ExportType = (typeof EXPORT_TYPES)[number]

export function isExportType(value: string): value is ExportType {
  return (EXPORT_TYPES as readonly string[]).includes(value)
}

export interface ExportColumn {
  key: string
  title: string
}

/** Format-neutral export payload: CSV and XLSX are rendered from the same table. */
export interface ExportTable {
  filename: string
  sheetName: string
  columns: ExportColumn[]
  rows: ReadonlyArray<object>
}

export interface ExportExtra {
  limit?: number
  threshold?: number
  days?: number
  entityType?: string
  entityId?: number
}

async function transactionRows(from?: Date, to?: Date): Promise<Array<Record<string, unknown>>> {
  const parts: string[] = []
  const params: unknown[] = []
  if (from) {
    params.push(toDbTimestamp(startOfDay(from)))
    parts.push(`t.date >= $${params.length}::timestamp`)
  }
  if (to) {
    params.push(toDbTimestamp(endOfDay(to)))
    parts.push(`t.date <= $${params.length}::timestamp`)
  }
  const where = parts.length ? `WHERE ${parts.join(' AND ')}` : ''

  // One row per transaction; per-product quantities are aggregated inside SQL (two
  // grouping levels, one ledger scan) so the route never loads individual lines.
  const rows = await query<{
    id: number
    date: Date
    type: string
    note: string
    supplier_name: string
    destination_name: string
    worker_name: string
    product_name: string | null
    total: number
  }>(
    `WITH per_product AS (
       SELECT ti."transactionId", ti."productName" AS pname,
              SUM(ABS(ti.delta))::bigint AS qty, MIN(ti.id) AS min_id
         FROM "TransactionItem" ti
         JOIN "transaction" t ON t.id = ti."transactionId"
         ${where}
        GROUP BY ti."transactionId", ti."productName"
     ),
     agg AS (
       SELECT "transactionId",
              string_agg(pname || '(' || qty || ')', ', ' ORDER BY min_id) AS product_name,
              SUM(qty)::int AS total
         FROM per_product
        GROUP BY "transactionId"
     )
     SELECT t.id, t.date, t.type,
            COALESCE(t.note, '') AS note,
            COALESCE(s.name, t."supplierName", '') AS supplier_name,
            COALESCE(d.name, t."destinationName", '') AS destination_name,
            COALESCE(w."fullName", '') AS worker_name,
            agg.product_name,
            COALESCE(agg.total, 0) AS total
       FROM "transaction" t
       LEFT JOIN agg ON agg."transactionId" = t.id
       LEFT JOIN supplier s ON s.id = t."supplierId"
       LEFT JOIN location d ON d.id = t."destinationId"
       LEFT JOIN worker w ON w.id = t."workerId"
       ${where}
      ORDER BY t.date DESC, t.id DESC`,
    params,
  )

  const dateFormat = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })

  return rows.map((r) => ({
    id: r.id,
    date: dateFormat.format(new Date(r.date)),
    productName: r.product_name || '',
    delta: r.total,
    type: r.type,
    supplierName: r.supplier_name,
    destinationName: r.destination_name,
    workerName: r.worker_name,
    note: r.note,
  }))
}

export async function buildExportTable(
  type: ExportType,
  from?: Date,
  to?: Date,
  extra: ExportExtra = {},
): Promise<ExportTable> {
  const ts = new Date().toISOString().slice(0, 10)

  switch (type) {
    case 'top-products': {
      const rows = await getTopProducts(from, to, extra.limit || 100)
      return {
        filename: `Топ-Товары-${ts}.csv`,
        sheetName: 'top-products',
        columns: [
          { key: 'name', title: 'Товар' },
          { key: 'total', title: 'Расход' },
        ],
        rows,
      }
    }
    case 'low-stock': {
      const rows = await getLowStock(extra.threshold || 10)
      return {
        filename: `Низкий остаток-${ts}.csv`,
        sheetName: 'low-stock',
        columns: [
          { key: 'id', title: 'ID' },
          { key: 'name', title: 'Товар' },
          { key: 'quantity', title: 'Остаток' },
        ],
        rows,
      }
    }
    case 'worker-performance': {
      const rows = await getWorkerPerformance(from, to)
      return {
        filename: `Статистика-Сотрудники-${ts}.csv`,
        sheetName: 'worker-performance',
        columns: [
          { key: 'workerName', title: 'Работник' },
          { key: 'transactionCount', title: 'Кол-во операций' },
          { key: 'totalQuantity', title: 'Всего товара в проводках' },
        ],
        rows,
      }
    }
    case 'consumption-forecast': {
      const forecast = await getConsumptionForecast(extra.days || 30)
      const rows = forecast.map((d) => ({
        ...d,
        daysToStockout: d.daysToStockout !== null ? Math.floor(d.daysToStockout) : '',
      }))
      return {
        filename: `Прогноз-Расхода-${ts}.csv`,
        sheetName: 'consumption-forecast',
        columns: [
          { key: 'productName', title: 'Товар' },
          { key: 'currentStock', title: 'Остаток' },
          { key: 'avgDailyConsumption', title: 'Сред. расход в день' },
          { key: 'daysToStockout', title: 'Дней до израсходования' },
        ],
        rows,
      }
    }
    case 'destination-stats': {
      const rows = await getDestinationStats(from, to)
      return {
        filename: `Статистика-Объекты-${ts}.csv`,
        sheetName: 'destination-stats',
        columns: [
          { key: 'destinationName', title: 'Объект' },
          { key: 'transactionCount', title: 'Кол-во операций' },
          { key: 'totalQuantity', title: 'Всего товара поставлено' },
        ],
        rows,
      }
    }
    case 'supplier-stats': {
      const rows = await getSupplierStats(from, to)
      return {
        filename: `Статистика-Поставщики-${ts}.csv`,
        sheetName: 'supplier-stats',
        columns: [
          { key: 'supplierName', title: 'Поставщик' },
          { key: 'transactionCount', title: 'Кол-во операций' },
          { key: 'totalQuantity', title: 'Всего товара поставлено' },
        ],
        rows,
      }
    }
    case 'transactions': {
      return {
        filename: `Проводки-${ts}.csv`,
        sheetName: 'transactions',
        columns: [
          { key: 'id', title: 'ID' },
          { key: 'date', title: 'Дата' },
          { key: 'productName', title: 'Товар' },
          { key: 'delta', title: 'Количество' },
          { key: 'type', title: 'Тип' },
          { key: 'supplierName', title: 'Поставщик' },
          { key: 'destinationName', title: 'Объект' },
          { key: 'workerName', title: 'Работник' },
          { key: 'note', title: 'Примечание' },
        ],
        rows: await transactionRows(from, to),
      }
    }
    case 'entity': {
      const entityType = extra.entityType ?? ''
      if (!isEntityType(entityType)) {
        throw badRequest('entityType must be one of product|worker|supplier|destination')
      }
      if (!extra.entityId) throw badRequest('entityId is required')
      const entity = await getEntityTitle(entityType, extra.entityId)
      const rows = await getEntityTransactions(entityType, extra.entityId, from, to, 5000)
      const typeLabel: Record<EntityType, string> = {
        product: 'Товар',
        worker: 'Сотрудник',
        supplier: 'Поставщик',
        destination: 'Объект',
      }
      const dateFormat = new Intl.DateTimeFormat('ru-RU', {
        timeZone: 'Europe/Moscow',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
      return {
        filename: `Отчет-${typeLabel[entityType]}-${entity.name}-${ts}.csv`,
        sheetName: 'entity-report',
        columns: [
          { key: 'id', title: 'ID' },
          { key: 'date', title: 'Дата' },
          { key: 'type', title: 'Тип' },
          { key: 'productName', title: 'Товар' },
          { key: 'quantity', title: 'Количество' },
          { key: 'supplierName', title: 'Поставщик' },
          { key: 'destinationName', title: 'Объект' },
          { key: 'workerName', title: 'Сотрудник' },
          { key: 'authorUsername', title: 'Автор' },
          { key: 'note', title: 'Примечание' },
        ],
        rows: rows.map((r) => ({
          id: r.id,
          date: dateFormat.format(new Date(r.date)),
          type: r.type === 'in' ? 'Приход' : 'Расход',
          productName: r.items.map((i) => `${i.productName}(${Math.abs(i.delta)})`).join(', '),
          quantity: r.quantity,
          supplierName: r.supplierName || '',
          destinationName: r.destinationName || '',
          workerName: r.workerName || '',
          authorUsername: r.authorUsername || '',
          note: r.note || '',
        })),
      }
    }
    default:
      throw badRequest('unknown export type')
  }
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  let s = String(value)
  // Guard spreadsheet formula injection for text cells only (numbers must stay numbers).
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function renderCsv(table: ExportTable): string {
  const header = table.columns.map((c) => csvCell(c.title)).join(',') + '\n'
  const rows = table.rows
    .map((row) => table.columns.map((c) => csvCell((row as Record<string, unknown>)[c.key])).join(','))
    .join('\n')
  return '\uFEFF' + header + rows
}

export async function renderXlsx(table: ExportTable): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'warehouse-keeper'
  const ws = wb.addWorksheet(table.sheetName || 'report')

  ws.addRow(table.columns.map((c) => c.title))
  for (const row of table.rows as ReadonlyArray<Record<string, unknown>>) {
    ws.addRow(
      table.columns.map((c) => {
        const value = row[c.key]
        return value === null || value === undefined ? '' : value
      }),
    )
  }

  const headerRow = ws.getRow(1)
  headerRow.eachCell((cell) => {
    cell.font = { bold: true }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } }
    cell.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    }
    cell.alignment = { vertical: 'middle', horizontal: 'left' }
  })

  ws.views = [{ state: 'frozen', ySplit: 1 }]

  const typedRows = table.rows as ReadonlyArray<Record<string, unknown>>
  ws.columns.forEach((col, index) => {
    let max = 10
    const key = table.columns[index].key
    const values = [table.columns[index].title, ...typedRows.map((r) => r[key])]
    for (const value of values) {
      const len = value === null || value === undefined ? 0 : String(value).length
      if (len > max) max = Math.min(80, len)
    }
    col.width = max + 2
  })

  return Buffer.from(await wb.xlsx.writeBuffer())
}
