# Warehouse Keeper

Warehouse management app: Express + PostgreSQL (`pg`, no ORM) backend and a static vanilla-JS frontend.

## Local setup

1. Start Postgres (the local Docker container is `wkeeper-pg`, mapped to host port `55432`):

   ```powershell
   docker start wkeeper-pg
   ```

2. Create `.env` in the project root:

   ```dotenv
   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/wkeeper_test
   JWT_SECRET=<long random string>
   # optional: comma-separated browser origins allowed via CORS (same-origin needs nothing)
   # CORS_ORIGINS=http://localhost:5173
   ```

   `JWT_SECRET` and `DATABASE_URL` are required — there is no fallback secret.

3. Install, migrate and seed:

   ```powershell
   npm install
   npm run db:migrate
   npm run seed
   ```

4. Start the app at <http://localhost:3000>:

   ```powershell
   npm run dev
   ```

Seed accounts (development only): `admin / admin123`, `worker1 / worker123`.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | ts-node-dev server with reload |
| `npm run build` / `npm start` | compile to `dist/` and run |
| `npm run db:migrate` | apply `db/migrations/*.sql` (tracked in `schema_migrations`) |
| `npm run seed` | reset and seed minimal base data (5 products) |
| `npm run seed:demo` | reset and seed ~1.5 months of realistic warehouse activity (30 products, 9 suppliers, 8 objects, 10 workers, 14 tools, ~350 transactions with edits) for UX testing |
| `npm test` | integration tests (needs a `*_test` database; uses `TEST_DATABASE_URL`, falls back to a `*_test` `DATABASE_URL`) |
| `npm run test:perf` | perf fixture + regenerates `docs/perf-baseline.md` |
| `npm run typecheck` / `npm run lint` | TypeScript check / ESLint |

Migrations and tests only run against databases whose name ends with `_test` (see `tests/guard.ts`).

## Roles

- **Worker**: current stock, dashboard stats/recent activity, supplier/location/worker lookups, and
  приход/расход (`adjust`, `transactions`, `bulk-adjust`). Everything else returns 403.
- **Admin**: everything, including products/workers/tools/suppliers/locations, reports/export, and note
  edits (recorded as `TransactionEdit` entities).

See `docs/backend-refactor.md` for architecture notes and the remaining backlog.
