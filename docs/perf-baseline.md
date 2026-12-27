# Perf baseline - report endpoints

Generated: 2026-12-25T12:49:44.987Z

Fixture: 2000 products, 50,000 transactions, 150,000 transaction items (see tests/perf/seed.ts).

**No thresholds** - informational only. Query count comes from the `dbMetrics` counter in `src/db.ts`; wall time is measured around the supertest request. Run with `npm run test:perf`.

| Endpoint | Queries | Wall time (ms) | Status |
|---|---|---|---|
| GET /api/transactions?limit=200 | 3 | 41 | 200 |
| GET /api/transactions | 3 | 19 | 200 |
| GET /api/reports/inventory | 2 | 108 | 200 |
| GET /api/reports/transactions | 3 | 132 | 200 |
| GET /api/reports/top-products | 2 | 83 | 200 |
| GET /api/reports/low-stock | 2 | 7 | 200 |
| GET /api/reports/worker-performance | 3 | 97 | 200 |
| GET /api/reports/consumption-forecast | 3 | 22 | 200 |
| GET /api/reports/destination-stats | 2 | 95 | 200 |
| GET /api/reports/supplier-stats | 2 | 98 | 200 |
| GET /api/reports/export?type=transactions&format=csv | 2 | 839 | 200 |
