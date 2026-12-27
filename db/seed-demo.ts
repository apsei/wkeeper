import * as dotenv from 'dotenv'
dotenv.config()
import * as bcrypt from 'bcryptjs'
import { closeDb, toDbTimestamp, tx } from '../src/db'

/**
 * Demo seed: fills the database with ~1.5 months of plausible warehouse activity
 * (products, suppliers, destinations, workers, tools, приход/расход journal, note edits).
 *
 * Deterministic: same RNG seed → same data. Ledger and product.quantity stay consistent
 * (every unit in stock comes from a transaction item).
 *
 * Run: npm run seed:demo   (WARNING: wipes existing data)
 */

const MSK_OFFSET_MS = 3 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const HISTORY_DAYS = 45

// --- deterministic RNG -------------------------------------------------------
function mulberry32(seed: number) {
  return function next() {
    let t = (seed += 0x6d2b79f5)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rnd = mulberry32(20261225)
const randInt = (min: number, max: number) => Math.floor(rnd() * (max - min + 1)) + min
const pick = <T,>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)]
const chance = (p: number) => rnd() < p

// --- reference data ----------------------------------------------------------
const SUPPLIERS = [
  { name: 'ООО «СтройБаза Юг»', phone: '+7-473-255-14-08', email: 'sales@stroybaza-yug.ru' },
  { name: 'ТД «ЭлектроМир»', phone: '+7-473-261-77-30', email: 'zakaz@electromir-vrn.ru' },
  { name: 'ООО «Крепёж-Опт»', phone: '+7-919-240-18-62', email: 'opt@krepezh-opt.ru' },
  { name: 'ИП Сидоров Алексей Валерьевич', phone: '+7-903-650-41-27', email: 'sidorov.a@mail.ru' },
  { name: 'ООО «ВоронежПласт»', phone: '+7-473-228-90-15', email: 'info@vrnplast.ru' },
  { name: 'ООО «ПрофМеталл»', phone: '+7-473-244-03-51', email: 'sale@profmetall-vrn.ru' },
  { name: 'ИП Кузнецова Елена Николаевна', phone: '+7-951-842-66-19', email: 'kuznetsova.en@yandex.ru' },
  { name: 'ООО «Чистый Дом»', phone: '+7-473-212-45-88', email: 'order@chdom.ru' },
  { name: 'ООО «Ромашка-Строй»', phone: '+7-473-200-11-22', email: 'info@romashka-stroy.ru', deleted: true },
]

const LOCATIONS = [
  { name: 'ЖК «Северный», корпус 2', city: 'Воронеж', district: 'Северный', address: 'ул. Хользунова, 42к2' },
  { name: 'ЖК «Олимпийский», 3 очередь', city: 'Воронеж', district: 'Центральный', address: 'Олимпийский бульвар, 12' },
  { name: 'БЦ «Премьер», 4 этаж', city: 'Воронеж', district: 'Центральный', address: 'ул. Кольцовская, 35' },
  { name: 'Школа №48 (капремонт)', city: 'Воронеж', district: 'Коминтерновский', address: 'ул. 60-й Армии, 18' },
  { name: 'Склад-ангар на Пекинской', city: 'Воронеж', district: 'Железнодорожный', address: 'ул. Пекинская, 140' },
  { name: 'Магазин на Кольцовской', city: 'Воронеж', district: 'Центральный', address: 'ул. Кольцовская, 9' },
  { name: 'Больница №7, пищеблок', city: 'Воронеж', district: 'Советский', address: 'ул. Космонавтов, 44' },
  { name: 'Объект «Старый склад»', city: 'Воронеж', district: 'Левобережный', address: 'ул. Минская, 3', deleted: true },
]

const WORKERS = [
  { fullName: 'Иванов Сергей Петрович', position: 'Кладовщик', phone: '+7-910-240-11-53' },
  { fullName: 'Петров Алексей Викторович', position: 'Монтажник', phone: '+7-903-845-20-16' },
  { fullName: 'Сидоренко Дмитрий Олегович', position: 'Электрик', phone: '+7-951-760-33-84' },
  { fullName: 'Кузнецова Анна Сергеевна', position: 'Прораб', phone: '+7-919-180-45-29' },
  { fullName: 'Морозов Игорь Павлович', position: 'Монтажник', phone: '+7-904-210-77-38' },
  { fullName: 'Волков Никита Андреевич', position: 'Разнорабочий', phone: '+7-952-541-08-92' },
  { fullName: 'Зайцев Роман Евгеньевич', position: 'Водитель', phone: '+7-961-115-62-47' },
  { fullName: 'Белова Екатерина Ивановна', position: 'Кладовщик', phone: '+7-920-467-29-15' },
  { fullName: 'Григорьев Павел Денисович', position: 'Электрик', phone: '+7-908-142-56-71' },
  { fullName: 'Соколов Илья Игоревич', position: 'Разнорабочий', phone: '+7-904-800-31-25', deleted: true },
]

// name, unit, opening stock, movement weight (how often the item is picked)
const PRODUCTS: Array<[string, string, number, number]> = [
  ['Отвертка Phillips PH2 100 мм', 'шт', 60, 3],
  ['Саморез по дереву 4.2×75 (уп. 200 шт)', 'упак', 120, 5],
  ['Дюбель-гвоздь 6×40 (уп. 100 шт)', 'упак', 90, 4],
  ['Проволока вязальная 1.2 мм', 'кг', 80, 2],
  ['Лист гипсокартона KNAUF 12.5 мм', 'шт', 140, 4],
  ['Профиль направляющий ПН 50/40', 'шт', 200, 4],
  ['Профиль стоечный ПС 50/50', 'шт', 180, 3],
  ['Кабель ВВГнг-LS 3×2.5', 'м', 450, 5],
  ['Кабель ВВГнг-LS 3×1.5', 'м', 600, 4],
  ['Автоматический выключатель IEK 16А', 'шт', 26, 3],
  ['Подрозетник установочный', 'шт', 250, 2],
  ['Гофра ПВХ 20 мм', 'м', 300, 2],
  ['Кабель-канал 40×25', 'м', 220, 2],
  ['Светильник светодиодный 36 Вт', 'шт', 18, 2],
  ['Прожектор LED 50 Вт', 'шт', 30, 1],
  ['Грунтовка глубокого проникновения 10 л', 'шт', 55, 3],
  ['Шпаклёвка гипсовая 20 кг', 'меш', 70, 3],
  ['Плиточный клей 25 кг', 'меш', 110, 4],
  ['Затирка для швов серая 2 кг', 'шт', 22, 2],
  ['Пена монтажная профессиональная 750 мл', 'шт', 95, 4],
  ['Герметик силиконовый санитарный', 'шт', 65, 2],
  ['Цемент М500 25 кг', 'меш', 130, 4],
  ['Песок строительный (мешок 50 кг)', 'меш', 150, 3],
  ['Кирпич облицовочный', 'шт', 900, 2],
  ['Изолента ПВХ 19 мм', 'шт', 85, 2],
  ['Стяжка нейлоновая 200 мм (уп. 100 шт)', 'упак', 60, 3],
  ['Перчатки нитриловые (уп. 50 пар)', 'упак', 75, 4],
  ['Респиратор FFP2', 'шт', 180, 3],
  ['Лезвие для строительного ножа (уп. 10 шт)', 'упак', 50, 2],
  ['Скотч двусторонний 50 мм', 'шт', 40, 2],
]

const TOOLS: Array<{ name: string; total: number }> = [
  { name: 'Перфоратор Makita HR2470', total: 3 },
  { name: 'Шуруповёрт DeWalt DCD771', total: 4 },
  { name: 'Лазерный уровень Bosch GLL 3-80', total: 2 },
  { name: 'Стремянка алюминиевая 3 м', total: 5 },
  { name: 'Сварочный инвертор Ресанта САИ-220', total: 2 },
  { name: 'УШМ Makita GA5030 125 мм', total: 3 },
  { name: 'Лобзик электрический Bosch', total: 2 },
  { name: 'Генератор бензиновый 3 кВт', total: 1 },
  { name: 'Тепловая пушка 3 кВт', total: 2 },
  { name: 'Компрессор масляный 50 л', total: 1 },
  { name: 'Бензопила Husqvarna 137', total: 1 },
  { name: 'Шлифмашина эксцентриковая', total: 3 },
  { name: 'Набор ключей комбинированных 12–32', total: 6 },
  { name: 'Молоток отбойный', total: 1 },
]

const NOTES = [
  'Плановая закупка',
  'Выдача на объект',
  'Допоставка по заявке',
  'По заявке прораба',
  'Возврат неиспользованного остатка',
  'Закрытие смены',
  'Срочно на объект',
  'Инвентаризация',
  'Передача между объектами',
  'Подготовка к отгрузке',
  'Уточнение количества по накладной',
  'Довоз',
  'Остаток с прошлой недели',
]

const EDITED_NOTES = [
  'Уточнено: фактически отгружено меньше',
  'Сверено с накладной, количество верное',
  'Поменяли объект доставки',
  'Добавил комментарий для бухгалтерии',
  'Закрыли заявку полностью',
]

// --- time helpers ------------------------------------------------------------
const nowMs = Date.now()
// "Moscow now" shifted so UTC getters return Moscow wall-clock fields.
const mskNow = new Date(nowMs + MSK_OFFSET_MS)

function moscowDayOfWeek(daysAgo: number): number {
  return new Date(Date.UTC(mskNow.getUTCFullYear(), mskNow.getUTCMonth(), mskNow.getUTCDate() - daysAgo)).getUTCDay()
}

/** Actual UTC instant whose Moscow wall-clock is `daysAgo` at hour:minute. */
function moscowDate(daysAgo: number, hour: number, minute: number): Date {
  const wall = Date.UTC(mskNow.getUTCFullYear(), mskNow.getUTCMonth(), mskNow.getUTCDate() - daysAgo, hour, minute, 0)
  return new Date(wall - MSK_OFFSET_MS)
}

function todayMinutesAgo(minMinutes: number, maxMinutes: number): Date {
  const nowMskMinutes = mskNow.getUTCHours() * 60 + mskNow.getUTCMinutes()
  // never cross midnight into yesterday
  const cap = Math.min(maxMinutes, Math.max(6, nowMskMinutes - 2))
  const minutes = Math.min(cap, Math.max(2, randInt(minMinutes, Math.max(minMinutes, cap))))
  return new Date(nowMs - minutes * 60_000)
}

// --- main --------------------------------------------------------------------
interface ProductState {
  id: number
  name: string
  unit: string
  weight: number
  stock: number
  lastMove: Date | null
}

async function main() {
  const adminPass = await bcrypt.hash('admin123', 10)
  const workerPass = await bcrypt.hash('worker123', 10)
  const axPass = await bcrypt.hash('tNNzvoO44', 10)

  const summary = await tx(async (client) => {
    const ins = async <T = any>(sql: string, params: unknown[] = []): Promise<T> => (await client.query(sql, params)).rows[0]

    await client.query(
      `TRUNCATE TABLE "TransactionEdit", "TransactionItem", "transaction", "ToolAssignment", tool, worker, supplier, location, product, "User" RESTART IDENTITY CASCADE`,
    )

    // --- users (same logins as `npm run seed`) ---
    await client.query(
      `INSERT INTO "User" (username, "passwordHash", role, "createdAt") VALUES
         ('axelerator', $1, 'admin', $2::timestamp),
         ('admin', $3, 'admin', $2::timestamp),
         ('worker1', $4, 'worker', $2::timestamp)`,
      [axPass, toDbTimestamp(moscowDate(90, 9, 0)), adminPass, workerPass],
    )
    const ADMIN_ID = 2
    const WORKER_LOGIN_ID = 3

    // --- suppliers / locations / workers ---
    const supplierIds: number[] = []
    const supplierNames = new Map<number, string>()
    for (const s of SUPPLIERS) {
      const row = await ins<{ id: number; name: string }>(
        `INSERT INTO supplier (name, phone, email, deleted, "createdAt") VALUES ($1, $2, $3, $4, $5::timestamp) RETURNING id, name`,
        [s.name, s.phone, s.email, !!(s as any).deleted, toDbTimestamp(moscowDate(randInt(70, 95), randInt(9, 17), randInt(0, 59)))],
      )
      supplierIds.push(row.id)
      supplierNames.set(row.id, row.name)
    }
    const activeSupplierIds = supplierIds.slice(0, 8)

    const locationIds: number[] = []
    const locationNames = new Map<number, string>()
    for (const l of LOCATIONS) {
      const row = await ins<{ id: number; name: string }>(
        `INSERT INTO location (name, city, district, address, deleted, "createdAt") VALUES ($1, $2, $3, $4, $5, $6::timestamp) RETURNING id, name`,
        [l.name, l.city, l.district, l.address, !!(l as any).deleted, toDbTimestamp(moscowDate(randInt(70, 95), randInt(9, 17), randInt(0, 59)))],
      )
      locationIds.push(row.id)
      locationNames.set(row.id, row.name)
    }
    const activeLocationIds = locationIds.slice(0, 7)

    const workerIds: number[] = []
    const workerNames = new Map<number, string>()
    for (const w of WORKERS) {
      const row = await ins<{ id: number; fullName: string }>(
        `INSERT INTO worker ("fullName", phone, position, deleted, "createdAt") VALUES ($1, $2, $3, $4, $5::timestamp) RETURNING id, "fullName"`,
        [w.fullName, w.phone, w.position, !!(w as any).deleted, toDbTimestamp(moscowDate(randInt(70, 95), randInt(9, 17), randInt(0, 59)))],
      )
      workerIds.push(row.id)
      workerNames.set(row.id, row.fullName)
    }
    const activeWorkerIds = workerIds.slice(0, 9)

    // --- products ---
    const products: ProductState[] = []
    for (const [name, unit, opening, weight] of PRODUCTS) {
      const row = await ins<{ id: number }>(
        `INSERT INTO product (name, "nameNormalized", unit, quantity, sku, "createdAt", "updatedAt")
         VALUES ($1, $2, $3, 0, NULL, $4::timestamp, $4::timestamp) RETURNING id`,
        [name, name.toLowerCase(), unit, toDbTimestamp(moscowDate(randInt(72, 92), randInt(9, 17), randInt(0, 59)))],
      )
      products.push({ id: row.id, name, unit, weight, stock: opening, lastMove: null })
    }
    const byName = (name: string) => products.find((p) => p.name === name)!

    // --- transaction helper ---
    const transactions: Array<{ id: number; date: Date; note: string | null }> = []
    let itemCount = 0

    async function addTransaction(input: {
      type: 'in' | 'out'
      date: Date
      items: Array<{ product: ProductState; qty: number }>
      supplierId?: number | null
      destinationId?: number | null
      workerId?: number | null
      note?: string | null
      authorId: number
    }): Promise<void> {
      const supplierId = input.type === 'in' ? input.supplierId ?? null : input.supplierId ?? null
      const destinationId = input.destinationId ?? null
      const workerId = input.workerId ?? null
      const row = await ins<{ id: number }>(
        `INSERT INTO "transaction" (type, date, "supplierName", "destinationName", "supplierId", "destinationId", "workerId", note, "authorId", "createdAt")
         VALUES ($1, $2::timestamp, $3, $4, $5, $6, $7, $8, $9, $2::timestamp) RETURNING id`,
        [
          input.type,
          toDbTimestamp(input.date),
          supplierId ? supplierNames.get(supplierId) ?? null : null,
          destinationId ? locationNames.get(destinationId) ?? null : null,
          supplierId,
          destinationId,
          workerId,
          input.note ?? null,
          input.authorId,
        ],
      )
      for (const it of input.items) {
        const delta = input.type === 'out' ? -it.qty : it.qty
        await client.query(
          `INSERT INTO "TransactionItem" ("transactionId", "productId", "productName", "productSku", delta) VALUES ($1, $2, $3, NULL, $4)`,
          [row.id, it.product.id, it.product.name, delta],
        )
        it.product.stock += delta
        it.product.lastMove = input.date
        itemCount++
      }
      transactions.push({ id: row.id, date: input.date, note: input.note ?? null })
    }

    function pickWeighted(list: ProductState[]): ProductState {
      const total = list.reduce((sum, p) => sum + p.weight, 0)
      let r = rnd() * total
      for (const p of list) {
        r -= p.weight
        if (r <= 0) return p
      }
      return list[list.length - 1]
    }

    function pickAuthor(): number {
      return chance(0.68) ? WORKER_LOGIN_ID : ADMIN_ID
    }

    // Products that should finish low: they are only restocked when stock drops below 20,
    // so normal consumption keeps them near zero without unrealistic write-offs.
    const LOW_STOCK_NAMES = new Set([
      'Автоматический выключатель IEK 16А',
      'Светильник светодиодный 36 Вт',
      'Затирка для швов серая 2 кг',
    ])

    function makeOutItems(): Array<{ product: ProductState; qty: number }> {
      const items: Array<{ product: ProductState; qty: number }> = []
      const used = new Set<number>()
      const wanted = chance(0.16) ? 2 : 1
      for (let n = 0; n < wanted; n++) {
        const candidates = products.filter((p) => p.stock > 0 && !used.has(p.id))
        if (candidates.length === 0) break
        const p = pickWeighted(candidates)
        const maxQty = Math.min(p.stock, chance(0.12) ? 24 : 11)
        const qty = LOW_STOCK_NAMES.has(p.name) ? randInt(1, Math.min(maxQty, 7)) : randInt(1, Math.max(1, maxQty))
        used.add(p.id)
        items.push({ product: p, qty })
      }
      return items
    }

    function makeInItems(): Array<{ product: ProductState; qty: number }> {
      const items: Array<{ product: ProductState; qty: number }> = []
      const used = new Set<number>()
      const wanted = chance(0.18) ? 2 : 1
      for (let n = 0; n < wanted; n++) {
        const candidates = products.filter(
          (p) => !used.has(p.id) && p.stock < 1200 && (!LOW_STOCK_NAMES.has(p.name) || p.stock <= 10),
        )
        if (candidates.length === 0) break
        const p = pickWeighted(candidates)
        // Low-stock products follow a reorder point: small top-ups only when nearly empty,
        // so natural consumption keeps them (nearly) out of stock.
        const qty = LOW_STOCK_NAMES.has(p.name)
          ? randInt(9, 15)
          : p.weight >= 4 ? randInt(18, 55) : randInt(10, 35)
        used.add(p.id)
        items.push({ product: p, qty })
      }
      return items
    }

    // --- opening balances (46 days ago): one "in" transaction per supplier group ---
    const openingDate = moscowDate(HISTORY_DAYS + 1, 10, 30)
    const groups = new Map<number, Array<{ product: ProductState; qty: number }>>()
    products.forEach((p, idx) => {
      const sid = activeSupplierIds[idx % activeSupplierIds.length]
      const list = groups.get(sid) ?? []
      const opening = p.stock
      p.stock = 0 // opening stock is applied by the ledger transaction below
      list.push({ product: p, qty: opening })
      groups.set(sid, list)
    })
    for (const [sid, items] of groups) {
      await addTransaction({
        type: 'in',
        date: new Date(openingDate.getTime() + randInt(0, 90) * 60_000),
        items,
        supplierId: sid,
        note: 'Начальные остатки',
        authorId: ADMIN_ID,
      })
    }

    // --- daily activity over the last 45 days ---
    for (let daysAgo = HISTORY_DAYS; daysAgo >= 0; daysAgo--) {
      const dow = moscowDayOfWeek(daysAgo)
      const isWeekend = dow === 0 || dow === 6
      let txCount = isWeekend ? randInt(1, 4) : randInt(5, 11)
      if (daysAgo === 0) txCount = randInt(4, 7)

      const slots: Date[] = []
      if (daysAgo === 0) {
        for (let i = 0; i < txCount; i++) slots.push(todayMinutesAgo(8, 420))
        slots.sort((a, b) => a.getTime() - b.getTime())
      } else {
        for (let i = 0; i < txCount; i++) slots.push(moscowDate(daysAgo, randInt(8, 19), randInt(0, 59)))
        slots.sort((a, b) => a.getTime() - b.getTime())
      }

      for (const date of slots) {
        // Weekends lean toward приход/закупка, weekdays toward расход (roughly steady stock).
        const inProbability = isWeekend ? 0.42 : 0.29
        const type: 'in' | 'out' = chance(inProbability) ? 'in' : 'out'
        const items = type === 'in' ? makeInItems() : makeOutItems()
        if (items.length === 0) continue

        const note = chance(0.28) ? pick(NOTES) : null
        if (type === 'in') {
          await addTransaction({
            type,
            date,
            items,
            supplierId: chance(0.92) ? pick(activeSupplierIds) : null,
            note,
            authorId: pickAuthor(),
          })
        } else {
          await addTransaction({
            type,
            date,
            items,
            destinationId: chance(0.94) ? pick(activeLocationIds) : null,
            workerId: chance(0.9) ? pick(activeWorkerIds) : null,
            note,
            authorId: pickAuthor(),
          })
        }
      }
    }

    // --- make sure a few products end low / out of stock (drives low-stock + forecast) ---
    const drainTargets: Array<[string, number, string]> = [
      ['Автоматический выключатель IEK 16А', 4, 'Инвентаризация: выявлена недостача'],
      ['Светильник светодиодный 36 Вт', 0, 'Инвентаризация: списание недостачи'],
      ['Затирка для швов серая 2 кг', 6, 'Инвентаризация: выявлена недостача'],
    ]
    for (let i = 0; i < drainTargets.length; i++) {
      const [name, target, note] = drainTargets[i]
      const p = byName(name)
      const diff = p.stock - target
      // Keep the adjustment realistic: if consumption did not bring the item low enough,
      // split the remainder into normal "выдача" transactions instead of one huge write-off.
      if (diff <= 0) continue
      if (diff <= 12) {
        // Small final shortage — a believable single inventory adjustment.
        await addTransaction({
          type: 'out',
          date: todayMinutesAgo(30 + i * 12, 90 + i * 12),
          items: [{ product: p, qty: diff }],
          destinationId: activeLocationIds[i % activeLocationIds.length],
          workerId: activeWorkerIds[i % activeWorkerIds.length],
          note,
          authorId: ADMIN_ID,
        })
      } else {
        // Rare fallback: spread the remainder over the last few days as ordinary выдачи.
        let left = diff
        let step = 0
        while (left > 0) {
          const qty = Math.min(left, randInt(4, 8))
          const daysBack = randInt(0, 4)
          const date = daysBack === 0 ? todayMinutesAgo(45 + step * 9, 150 + step * 9) : moscowDate(daysBack, randInt(9, 18), randInt(0, 59))
          await addTransaction({
            type: 'out',
            date,
            items: [{ product: p, qty }],
            destinationId: activeLocationIds[(i + step) % activeLocationIds.length],
            workerId: activeWorkerIds[(i + step) % activeWorkerIds.length],
            note: chance(0.5) ? pick(NOTES) : null,
            authorId: pickAuthor(),
          })
          left -= qty
          step++
        }
      }
    }

    // --- archived (soft-deleted) counterparties keep their history ---
    // A soft-deleted supplier, object or worker stays referenced by past transactions, so
    // the journal search must still find them by the archived name (live row + snapshot).
    const archivedSupplierId = supplierIds[activeSupplierIds.length] ?? null
    const archivedLocationId = locationIds[activeLocationIds.length] ?? null
    const archivedWorkerId = workerIds[activeWorkerIds.length] ?? null

    async function addArchivedOut(
      date: Date,
      product: ProductState,
      wanted: number,
      opts: { destinationId?: number | null; workerId?: number | null; note: string; authorId: number },
    ): Promise<void> {
      const qty = Math.min(wanted, product.stock)
      if (qty <= 0) return
      await addTransaction({
        type: 'out',
        date,
        items: [{ product, qty }],
        destinationId: opts.destinationId ?? null,
        workerId: opts.workerId ?? null,
        note: opts.note,
        authorId: opts.authorId,
      })
    }

    if (archivedSupplierId) {
      // deliveries from the archived supplier «ООО «Ромашка-Строй»»
      const cable = byName('Кабель ВВГнг-LS 3×2.5')
      const putty = byName('Шпаклёвка гипсовая 20 кг')
      const primer = byName('Грунтовка глубокого проникновения 10 л')
      await addTransaction({
        type: 'in',
        date: moscowDate(33, 11, 25),
        items: [{ product: cable, qty: 45 }],
        supplierId: archivedSupplierId,
        note: 'Допоставка по заявке',
        authorId: ADMIN_ID,
      })
      await addTransaction({
        type: 'in',
        date: moscowDate(26, 15, 10),
        items: [{ product: putty, qty: 25 }, { product: primer, qty: 20 }],
        supplierId: archivedSupplierId,
        note: 'Плановая закупка',
        authorId: ADMIN_ID,
      })
      await addTransaction({
        type: 'in',
        date: moscowDate(18, 9, 50),
        items: [{ product: cable, qty: 30 }],
        supplierId: archivedSupplierId,
        note: 'Остаток с прошлой недели',
        authorId: WORKER_LOGIN_ID,
      })
    }

    if (archivedLocationId) {
      // shipments to the archived object «Объект «Старый склад»»
      await addArchivedOut(moscowDate(29, 10, 15), byName('Кабель ВВГнг-LS 3×2.5'), 12, {
        destinationId: archivedLocationId,
        workerId: activeWorkerIds[1],
        note: 'Выдача на объект',
        authorId: WORKER_LOGIN_ID,
      })
      await addArchivedOut(moscowDate(21, 13, 40), byName('Шпаклёвка гипсовая 20 кг'), 8, {
        destinationId: archivedLocationId,
        workerId: activeWorkerIds[5],
        note: 'По заявке прораба',
        authorId: WORKER_LOGIN_ID,
      })
      await addArchivedOut(moscowDate(11, 16, 5), byName('Грунтовка глубокого проникновения 10 л'), 6, {
        destinationId: archivedLocationId,
        workerId: activeWorkerIds[3],
        note: 'Передача между объектами',
        authorId: ADMIN_ID,
      })
    }

    if (archivedWorkerId) {
      // errands of the archived worker «Соколов Илья Игоревич»
      await addArchivedOut(moscowDate(27, 9, 30), byName('Перчатки нитриловые (уп. 50 пар)'), 4, {
        destinationId: activeLocationIds[2],
        workerId: archivedWorkerId,
        note: 'Выдача на объект',
        authorId: WORKER_LOGIN_ID,
      })
      await addArchivedOut(moscowDate(16, 12, 20), byName('Плиточный клей 25 кг'), 6, {
        destinationId: activeLocationIds[4],
        workerId: archivedWorkerId,
        note: 'Закрытие смены',
        authorId: WORKER_LOGIN_ID,
      })
      await addArchivedOut(moscowDate(7, 15, 45), byName('Профиль направляющий ПН 50/40'), 10, {
        destinationId: activeLocationIds[0],
        workerId: archivedWorkerId,
        note: 'Подготовка к отгрузке',
        authorId: ADMIN_ID,
      })
    }

    // --- hard-deleted product: only its snapshot survives in the journal ---
    // The product was removed from the catalog completely, so its stock is out of the
    // warehouse totals, but the transactions still show the snapshot name and SKU.
    const removedName = 'Кабель КГ 3×2.5 (снят с учёта)'
    const removedSku = 'KG-3x2.5-OLD'
    const removedRow = await ins<{ id: number }>(
      `INSERT INTO product (name, "nameNormalized", unit, quantity, sku, "createdAt", "updatedAt")
       VALUES ($1, $2, 'м', 0, $3, $4::timestamp, $4::timestamp) RETURNING id`,
      [removedName, removedName.toLowerCase(), removedSku, toDbTimestamp(moscowDate(42, 10, 0))],
    )
    const removed: ProductState = { id: removedRow.id, name: removedName, unit: 'м', weight: 1, stock: 0, lastMove: null }
    await addTransaction({
      type: 'in',
      date: moscowDate(40, 11, 20),
      items: [{ product: removed, qty: 80 }],
      supplierId: activeSupplierIds[0],
      note: 'Поставка кабеля КГ',
      authorId: ADMIN_ID,
    })
    await addTransaction({
      type: 'out',
      date: moscowDate(31, 14, 5),
      items: [{ product: removed, qty: 25 }],
      destinationId: activeLocationIds[1],
      workerId: activeWorkerIds[2],
      note: 'Выдача на объект',
      authorId: WORKER_LOGIN_ID,
    })
    await addTransaction({
      type: 'out',
      date: moscowDate(20, 9, 40),
      items: [{ product: removed, qty: 18 }],
      destinationId: activeLocationIds[3],
      workerId: activeWorkerIds[4],
      note: 'Выдача на объект',
      authorId: WORKER_LOGIN_ID,
    })
    await addTransaction({
      type: 'out',
      date: moscowDate(9, 16, 15),
      items: [{ product: removed, qty: 12 }],
      destinationId: activeLocationIds[5],
      workerId: activeWorkerIds[0],
      note: 'Довоз',
      authorId: ADMIN_ID,
    })
    await client.query('UPDATE "TransactionItem" SET "productSku" = $2 WHERE "productId" = $1', [removed.id, removedSku])
    await client.query('DELETE FROM product WHERE id = $1', [removed.id])

    // --- note edits (TransactionEdit entities) on recent transactions ---
    let editCount = 0
    const recentWithNotes = transactions.filter(
      (t) => t.note && t.note !== 'Начальные остатки' && t.date.getTime() < nowMs - 2 * 3600_000 && t.date.getTime() > nowMs - 20 * DAY_MS,
    )
    const editTargets = new Set<number>()
    for (let i = 0; i < 40 && editTargets.size < 11 && recentWithNotes.length > 0; i++) {
      editTargets.add(pick(recentWithNotes).id)
    }
    for (const txId of editTargets) {
      const t = transactions.find((x) => x.id === txId)!
      let currentNote = t.note
      const edit1At = Math.min(t.date.getTime() + randInt(2, 20) * 3600_000, nowMs - 40 * 60_000)
      if (edit1At <= t.date.getTime()) continue
      const newNote1 = pick(EDITED_NOTES)
      await client.query(
        `INSERT INTO "TransactionEdit" ("transactionId", "userId", username, action, "beforeData", "afterData", "editedAt")
         VALUES ($1, $2, 'admin', 'note', $3::jsonb, $4::jsonb, $5::timestamp)`,
        [txId, ADMIN_ID, JSON.stringify({ note: currentNote }), JSON.stringify({ note: newNote1 }), toDbTimestamp(new Date(edit1At))],
      )
      editCount++
      currentNote = newNote1

      // Every third edited transaction gets a second correction.
      if (editTargets.size > 0 && editCount % 3 === 0) {
        const edit2At = Math.min(edit1At + randInt(1, 6) * 3600_000, nowMs - 10 * 60_000)
        if (edit2At > edit1At) {
          const newNote2 = pick(EDITED_NOTES)
          if (newNote2 !== currentNote) {
            await client.query(
              `INSERT INTO "TransactionEdit" ("transactionId", "userId", username, action, "beforeData", "afterData", "editedAt")
               VALUES ($1, $2, 'admin', 'note', $3::jsonb, $4::jsonb, $5::timestamp)`,
              [txId, ADMIN_ID, JSON.stringify({ note: currentNote }), JSON.stringify({ note: newNote2 }), toDbTimestamp(new Date(edit2At))],
            )
            editCount++
            currentNote = newNote2
          }
        }
      }

      await client.query('UPDATE "transaction" SET note = $2 WHERE id = $1', [txId, currentNote])
    }

    // --- persist final stock and timestamps ---
    for (const p of products) {
      await client.query(
        `UPDATE product SET quantity = $2, "updatedAt" = $3::timestamp WHERE id = $1`,
        [p.id, p.stock, toDbTimestamp(p.lastMove ?? openingDate)],
      )
    }

    // --- tools + assignments ---
    let toolAssignmentCount = 0
    for (const t of TOOLS) {
      const toolRow = await ins<{ id: number }>(
        `INSERT INTO tool (name, "totalQuantity", "availableQuantity", deleted, "createdAt", "updatedAt")
         VALUES ($1, $2, $2, false, $3::timestamp, $4::timestamp) RETURNING id`,
        [t.name, t.total, toDbTimestamp(moscowDate(randInt(55, 75), randInt(9, 17), 0)), toDbTimestamp(new Date(nowMs - randInt(2, 20) * DAY_MS))],
      )
      let issued = 0
      const activeCount = t.total >= 4 ? randInt(1, 2) : randInt(0, Math.min(1, t.total))
      const usedWorkers = new Set<number>()
      for (let i = 0; i < activeCount; i++) {
        const remaining = t.total - issued
        if (remaining <= 0) break
        const qty = remaining >= 3 ? randInt(1, Math.min(2, remaining)) : remaining
        const workersPool = activeWorkerIds.filter((w) => !usedWorkers.has(w))
        const wid = pick(workersPool)
        usedWorkers.add(wid)
        const assignedAt = new Date(nowMs - randInt(1, 28) * DAY_MS - randInt(0, 8) * 3600_000)
        await client.query(
          `INSERT INTO "ToolAssignment" ("toolId", "workerId", quantity, "assignedAt") VALUES ($1, $2, $3, $4::timestamp)`,
          [toolRow.id, wid, qty, toDbTimestamp(assignedAt)],
        )
        issued += qty
        toolAssignmentCount++
      }

      // historical (already returned) assignment to make the tool history look used
      if (t.total >= 2 && chance(0.6)) {
        const wid = pick(activeWorkerIds)
        const assignedAt = new Date(nowMs - randInt(34, 44) * DAY_MS)
        const returnedAt = new Date(assignedAt.getTime() + randInt(3, 12) * DAY_MS)
        await client.query(
          `INSERT INTO "ToolAssignment" ("toolId", "workerId", quantity, "assignedAt", "returnedAt") VALUES ($1, $2, $3, $4::timestamp, $5::timestamp)`,
          [toolRow.id, wid, randInt(1, t.total), toDbTimestamp(assignedAt), toDbTimestamp(returnedAt)],
        )
        toolAssignmentCount++
      }

      await client.query(`UPDATE tool SET "availableQuantity" = $2 WHERE id = $1`, [toolRow.id, t.total - issued])
    }

    // --- summary ---
    const counts = await client.query<{
      tx: number
      today: number
      editRows: number
      tools: number
      minDate: Date
      maxDate: Date
    }>(
      `SELECT (SELECT count(*)::int FROM "transaction") AS tx,
              (SELECT count(*)::int FROM "transaction" WHERE date >= (now() AT TIME ZONE 'UTC' - interval '20 hours')) AS today,
              (SELECT count(*)::int FROM "TransactionEdit") AS "editRows",
              (SELECT count(*)::int FROM tool) AS tools,
              (SELECT min(date) FROM "transaction") AS "minDate",
              (SELECT max(date) FROM "transaction") AS "maxDate"`,
    )

    return {
      products: products.length,
      suppliers: SUPPLIERS.length,
      locations: LOCATIONS.length,
      workers: WORKERS.length,
      tools: TOOLS.length,
      toolAssignments: toolAssignmentCount,
      transactions: counts.rows[0].tx,
      items: itemCount,
      edits: editCount,
      editRows: counts.rows[0].editRows,
      minDate: counts.rows[0].minDate,
      maxDate: counts.rows[0].maxDate,
      todayApprox: counts.rows[0].today,
      lowStock: products.filter((p) => p.stock <= 10).map((p) => `${p.name}: ${p.stock}`),
    }
  })

  console.log('demo seed done')
  console.log(JSON.stringify(summary, null, 2))
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(async () => {
    await closeDb()
  })
