import { query } from '../../src/db'

// Seeds the test database with a fixed-size perf fixture (2000 products, 50k transactions,
// 150k items). Uses set-based INSERT ... SELECT statements so seeding is fast.
export async function seedPerf() {
  const SUP = 20
  const LOC = 20
  const WRK = 20
  const PROD = 2000
  const TX = 50000
  const ITEMS = 150000

  await query(
    `INSERT INTO supplier (name)
     SELECT 'perf-sup-' || g FROM generate_series(0, $1 - 1) g`,
    [SUP],
  )
  await query(
    `INSERT INTO location (name, city)
     SELECT 'perf-loc-' || g, 'Voronezh' FROM generate_series(0, $1 - 1) g`,
    [LOC],
  )
  await query(
    `INSERT INTO worker ("fullName")
     SELECT 'perf-worker-' || g FROM generate_series(0, $1 - 1) g`,
    [WRK],
  )
  await query(
    `INSERT INTO product (name, "nameNormalized", unit, quantity)
     SELECT 'perf-prod-' || g, 'perf-prod-' || g, 'шт', g % 500 FROM generate_series(0, $1 - 1) g`,
    [PROD],
  )

  // Half "in" (supplier set), half "out" (destination + worker set), dates spread over a year.
  await query(
    `INSERT INTO "transaction" (type, date, "supplierId", "destinationId", "workerId", note)
     SELECT CASE WHEN g % 2 = 0 THEN 'in' ELSE 'out' END,
            (now() AT TIME ZONE 'UTC') - ((g * 37) % 365) * interval '1 day',
            CASE WHEN g % 2 = 0 THEN 1 + (g % $2) ELSE NULL END,
            CASE WHEN g % 2 = 1 THEN 1 + ((g * 3) % $3) ELSE NULL END,
            CASE WHEN g % 2 = 1 THEN 1 + ((g * 7) % $4) ELSE NULL END,
            CASE WHEN g % 10 = 0 THEN 'perf note' ELSE NULL END
       FROM generate_series(0, $1 - 1) g`,
    [TX, SUP, LOC, WRK],
  )

  // Deterministic pseudo-random spread across transactions and products (coprime multipliers).
  await query(
    `INSERT INTO "TransactionItem" ("transactionId", "productId", "productName", delta)
     SELECT t.id, p.id, p.name,
            CASE WHEN t.type = 'out' THEN -(1 + (g % 50)) ELSE (1 + (g % 50)) END
       FROM generate_series(0, $3 - 1) g
       JOIN "transaction" t ON t.id = 1 + ((g::bigint * 7919) % $1)
       JOIN product p ON p.id = 1 + ((g::bigint * 104729) % $2)`,
    [TX, PROD, ITEMS],
  )
}
