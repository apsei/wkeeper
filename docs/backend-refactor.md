# Backend refactor — batches 1–6

This document records what changed in the backend after the pre-refactor audit (`docs/audit.md`).
Scope agreed with the owner:

- Workers may only do **приход/расход** and see current stock (plus the lookups the dashboard needs).
- Posted ledger lines are no longer editable in place: corrections are new transactions, note edits are
  recorded as their own `TransactionEdit` entity.
- Prisma is removed; PostgreSQL is accessed through `pg` with SQL migrations.
- Batches 1–6: foundations, auth/security, stock integrity, reports/export, transactions list contract,
  and cleanup/structure. See the last section for the batch 4–6 changes.

## Data layer: Prisma → pg

| Before | After |
|---|---|
| `@prisma/client` + `prisma generate` + `prisma migrate deploy` | `pg` Pool (`src/db.ts`), SQL migrations in `db/migrations/*.sql` applied by `src/db/migrate.ts` (`npm run db:migrate`) |
| `prisma/schema.prisma` (kept untouched on disk for reference) | `db/migrations/001_baseline.sql` (idempotent baseline), `002_transaction_edits.sql`, `003_updated_at_defaults.sql`, `004_return_deleted_worker_tools.sql` |
| `prisma/seed.ts` | `db/seed.ts` (`npm run seed`) |
| test DB prepared by Prisma CLI | `tests/global-setup.ts` runs the same SQL migrations with `pg` |

All `timestamp(3)` columns keep storing UTC wall-clock values; `src/db.ts` parses them as UTC so the
API contract is unchanged. `DATABASE_URL` and `JWT_SECRET` are now required (`src/config.ts`).

Removed unused dependencies: `prisma`, `@prisma/client`, `handlebars`, `pdfkit`, `pdfmake`.
Removed stale font startup checks in `app.ts`. `docs/perf-baseline.md` was regenerated (`npm run test:perf`).

## Authorization matrix (enforced in the API, role read from DB on every request)

| Route | Worker | Admin |
|---|---|---|
| `POST /api/login` | public | public |
| `GET /api/me`, `GET /api/stats`, `GET /api/transactions/recent` | yes | yes |
| `GET /api/products`, `GET /api/suppliers`, `GET /api/locations` | yes | yes |
| `GET /api/workers` | minimal `{id, fullName}` lookup only | full records with assignments |
| `POST /api/products/:id/adjust`, `POST /api/transactions`, `POST /api/transactions/bulk-adjust` | yes (unless `permissions["inventory:transact"] === false`) | yes |
| everything else (`/api/search`, `/api/tools*`, product/supplier/location/worker mutations, `GET /api/transactions`, note edits, `/api/transactions/:id/edits`, `/api/reports/*`) | **403** | yes |

Details:

- `apiAuth` verifies the JWT once; `attachDbUser` loads `req.dbUser` from the database once per request.
  The role claim inside the token is ignored for authorization.
- Missing and invalid tokens both return `401 JSON`.
- The `axelerator` username bypass is gone.
- Login attempts are throttled: 10 failures per IP+username within 15 minutes → `429`.
- CORS is disabled by default (same-origin frontend needs no headers); set `CORS_ORIGINS` (comma-separated)
  to opt in.
- `frontend/auth.js` now logs out only on `401`; a `403` keeps the session and surfaces as a failed request.

## Stock integrity

- New `src/services/inventory.ts#createInventoryTransaction` is the single path for приход/расход
  (adjust, `POST /api/transactions`, `bulk-adjust`, and initial stock on product creation). It runs in
  one DB transaction, locks product rows in id order (`SELECT … FOR UPDATE`), validates stock bounds
  (0…65535) and writes ledger items + balances atomically.
- Creating a product with initial quantity is now one transaction with its initial `in` ledger row
  (previously the ledger write was swallowed on failure).
- Tool assignment/return/total edits lock the tool row and validate inside the transaction, so
  concurrent assigns/returns cannot drive `availableQuantity` negative or over-return. `quantity: 0`
  on unassign is rejected instead of being treated as "return everything".
- `POST/PATCH/DELETE /api/transactions/:id/items` were removed. They were unused by the UI, allowed
  rewriting posted history, and were the source of the item-delta race. Corrections are compensating
  transactions.
- `PATCH /api/transactions/:id` (admin-only) records every note change in `TransactionEdit`
  (`transactionId`, `userId`, `username`, `action`, `beforeData`, `afterData`, `editedAt`). The
  transaction row is still updated, but no edit row is written when the note is unchanged.
  `GET /api/transactions/:id/edits` returns the history; the
  transactions list includes `editCount` and the UI shows an “изменено N” badge on edited rows.
- Ledger snapshot names (`supplierName`, `destinationName`, `productName`) are preserved per transaction.

## Validation & error handling

- Global JSON error handler (`app.ts`) + `asyncHandler` wrapper on every async route: no more hanging
  requests or unhandled rejections. `AppError` maps to its status; Postgres `23505` → 409, `23503` → 400,
  malformed JSON/body → 400; unknown `/api/*` → 404 JSON.
- `src/lib/validate.ts`: body normalization, id/integer/range parsing, date parsing, LIKE wildcard escaping.
- `src/lib/phone.ts`: one phone normalizer shared by workers/suppliers.
- Shared parse errors map to 400; missing resources map to 404; in-transaction stock errors now map to
  400 instead of 500.
- Fixed concrete bugs: `GET /api/locations?showDeleted=true&search=…` crash, invalid `sortDir` → 500,
  negative/NaN pagination/report params, whitespace-only names on PATCH/POST, invalid dates.
- `GET /api/transactions?search=` now ORs product/supplier/destination/worker matches correctly
  (previously product matches were ANDed with the other entity matches).

## Batch 4–6: reports/export, transactions journal, structure

### Transactions journal contract (`GET /api/transactions`)

`GET /api/transactions` now returns **one row per transaction** with nested `items`:

```json
{ "id": 12, "date": "...", "type": "out", "delta": 3, "productName": "Пиво, Лист 2мм",
  "supplier": { "id": 1, "name": "..." }, "supplierName": "...", "supplierId": 1,
  "destination": { "id": 2, "name": "..." }, "destinationName": "...", "destinationId": 2,
  "worker": { "id": 1, "fullName": "..." }, "workerName": "...", "workerId": 1,
  "authorUsername": "admin", "note": "...", "editCount": 1,
  "items": [{ "id": 30, "productId": 5, "productName": "Пиво", "productSku": null, "delta": -1, "product": { "id": 5, "name": "Пиво" } }] }
```

- `total`, `limit`, `page` and screen rows are all measured in transactions: `total` is the count of
  matching transactions, a page contains at most `limit` transactions, and a multi-item transaction is
  never split across pages.
- Filtering (search, entity, product), sorting (`date/worker/type/product/quantity`, asc/desc) and
  pagination all happen in SQL before `LIMIT`. Product sort uses the joined product-name list; quantity
  sort uses `SUM(ABS(delta))`.
- `limit` is capped at 500 (default 200; invalid/≤0 falls back to 200).
- `frontend/transactions.html` consumes the grouped shape (and still accepts legacy flat rows). The
  author column now shows `@username`; the page defines its own `escapeHtml` helper (the author cell
  previously referenced an undefined function because the field was always empty).
- `/api/transactions/recent` stays a flat item list for the dashboard feed.

### Reports & export

- Query logic moved to `src/services/reports.ts`; `src/services/export.ts` owns export tables:
  `buildExportTable(type)` returns format-neutral `{ filename, sheetName, columns, rows }`, then
  `renderCsv(table)` or `renderXlsx(table)` produces the file. ExcelJS consumes rows directly — the old
  CSV → CSV-parser → XLSX round-trip and the hand-written CSV parser are gone, and XLSX filenames no
  longer get a duplicated date suffix.
- Transactions export aggregates per product inside SQL (two grouping levels, single ledger scan) and
  uses one cached `Intl.DateTimeFormat` instead of per-row `toLocaleString`.
- `top-products` ordering fixed: outgoing deltas are negative, so it now ranks by
  `SUM(ABS(delta)) DESC` (before it listed the least-consumed products first).
- `getInventoryStatus` and `getTransactionSummary` no longer load the whole ledger into memory; stats
  reports use one grouped query instead of N+1 queries. `getTransactionSummary` returns only the fields
  the frontend uses (`total`, `incoming`, `outgoing`, `daily`).
- `consumption-forecast` includes already out-of-stock products (they show 0 days left); the forecast
  horizon is the fixed 30 days the UI advertises (`FORECAST_HORIZON_DAYS`), while `days` remains the
  averaging window. Still validated to 1–365; zero stock still yields `daysToStockout: null`.
- `GET /api/suppliers` aggregates purchase history only for the suppliers being returned.
- Export: unknown type/format → 400, CSV text cells guarded against spreadsheet formula injection.
- Trimmed dead code: `parseBooleanQuery`, `forbidden`, `WK_QUERY_LOG`, `@types/bcryptjs` (bcryptjs 3
  ships its own types); merged duplicate import in `search-stats`.

### Perf baseline after batch 4–6 (`docs/perf-baseline.md`)

Fixture: 2,000 products / 50,000 transactions / 150,000 items.

| Endpoint | Queries | Wall time |
|---|---|---|
| `GET /api/transactions?limit=200` | 3 | 41 ms |
| `GET /api/reports/inventory` | 2 | 108 ms |
| `GET /api/reports/transactions` | 3 | 132 ms |
| `GET /api/reports/top-products` | 2 | 83 ms |
| `GET /api/reports/worker-performance` | 3 | 97 ms |
| `GET /api/reports/destination-stats` | 2 | 95 ms |
| `GET /api/reports/supplier-stats` | 2 | 98 ms |
| `GET /api/reports/export?type=transactions&format=csv` | 2 | 839 ms |

Before the SQL rewrite the same fixture measured 3,005 ms (inventory), 8,431 ms (transactions report),
31–32 queries for each stats report, and 11,486 ms (transactions export).

## Later increments (after batches 1-6)

- Unified list search (`frontend/js/list-search.js`) on the dashboard, transactions, workers, tools,
  destinations and suppliers: 300 ms debounce, Enter searches immediately, inline clear, result counter and
  empty state. List pages request `showDeleted=true` only for a non-empty query and mark matches
  «Удалён» / «В архиве»; archived cards/rows are read-only.
- Suppliers page is now a table with an expandable detail row showing every supplied item, totals and
  report links. Archived suppliers, destinations and workers stay findable via search and link to their
  entity report; journal search also matches snapshot names of deleted entities.
- `GET /api/reports/entity` and `GET /api/reports/export?type=entity` build a full report for one product,
  worker, supplier or destination. Hard-deleted products return 404; soft-deleted entities are supported.
  `reports.html` has an «Отчёт по одному объекту» card with deep links (`?entityType=&entityId=`).
- `DELETE /api/workers/:id` atomically closes the worker's open `ToolAssignment` rows (`returnedAt` set,
  history kept) and returns the quantities to `tool.availableQuantity`, responding
  `{ ok, returnedAssignments, returnedQuantity }`. `assignTool` locks the worker row, so a concurrent
  issue loses to deletion. Migration `004_return_deleted_worker_tools.sql` repairs already-stuck tools.
- `GET /api/tools?search=` matches the tool name or its active assignee (worker name/phone/position).
  `db/seed-demo.ts` seeds history for a soft-deleted supplier, location and worker plus a hard-deleted
  product, so archived-entity search and reports can be exercised on demo data.
- Page logic lives in `frontend/js/pages/<page>.js` (extracted from inline `<script>` blocks), so the
  `.html` files are markup only and GitHub's language bar reflects the real JS/TS code instead of
  counting inline scripts as HTML.

## Still open

- Frontend XSS in `transactions.html` / `index.html` (`tests/xss.test.ts` remains `it.fails`).
- `GET /api/transactions/recent` returns notes/authors to workers because the dashboard shows them.
- Login throttling is in-memory (per process).
- Role/permission model is still admin vs worker; `permissions` only gates `inventory:transact`.
- Soft-deleted supplier/location names still occupy the unique index (re-adding the same name fails).
- Seed still contains development credentials (`admin/admin123`, `worker1/worker123`).
- `prisma/schema.prisma` and `prisma/migrations` are left on disk unused (`prisma/seed.ts` was removed so
  `tsc` no longer typechecks it against the removed Prisma client); drop the folder when convenient.
- Editing-as-entity UI: only note edits are recorded (`TransactionEdit`); the journal shows an
  «изменено N» badge but there is no history modal, and quantity corrections are unlinked compensating
  transactions.
- Frontend worker UI: bulk row checkboxes are rendered for workers and header/body columns align.
