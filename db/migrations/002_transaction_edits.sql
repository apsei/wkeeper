-- Edits to posted transactions are their own append-only entity:
-- the transaction row keeps its current state, every change is recorded here.
DROP TABLE IF EXISTS _prisma_migrations;

CREATE TABLE IF NOT EXISTS "TransactionEdit" (
  id serial PRIMARY KEY,
  "transactionId" integer NOT NULL REFERENCES transaction(id) ON UPDATE CASCADE ON DELETE CASCADE,
  "userId" integer REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE SET NULL,
  username text,
  action text NOT NULL,
  "beforeData" jsonb,
  "afterData" jsonb,
  "editedAt" timestamp(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);
CREATE INDEX IF NOT EXISTS "TransactionEdit_transactionId_idx" ON "TransactionEdit" ("transactionId");

-- Report lookups by worker / destination.
CREATE INDEX IF NOT EXISTS "transaction_workerId_idx" ON transaction ("workerId");
CREATE INDEX IF NOT EXISTS "transaction_destinationId_idx" ON transaction ("destinationId");
