-- Baseline schema (matches the database previously managed by Prisma).
-- Idempotent: safe to run against an existing database.

CREATE TABLE IF NOT EXISTS product (
  id serial PRIMARY KEY,
  name text NOT NULL,
  "nameNormalized" text NOT NULL,
  unit text NOT NULL,
  quantity integer NOT NULL,
  sku text,
  "createdAt" timestamp(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
  "updatedAt" timestamp(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);
CREATE UNIQUE INDEX IF NOT EXISTS "product_nameNormalized_key" ON product ("nameNormalized");
CREATE INDEX IF NOT EXISTS "product_nameNormalized_idx" ON product ("nameNormalized");

CREATE TABLE IF NOT EXISTS worker (
  id serial PRIMARY KEY,
  "fullName" text NOT NULL,
  phone text,
  "position" text,
  deleted boolean NOT NULL DEFAULT false,
  "createdAt" timestamp(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);

CREATE TABLE IF NOT EXISTS supplier (
  id serial PRIMARY KEY,
  name text NOT NULL,
  phone text,
  email text,
  deleted boolean NOT NULL DEFAULT false,
  "createdAt" timestamp(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);
CREATE UNIQUE INDEX IF NOT EXISTS supplier_name_key ON supplier (name);

CREATE TABLE IF NOT EXISTS location (
  id serial PRIMARY KEY,
  name text NOT NULL,
  city text,
  district text,
  address text,
  deleted boolean NOT NULL DEFAULT false,
  "createdAt" timestamp(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);
CREATE UNIQUE INDEX IF NOT EXISTS location_name_key ON location (name);

CREATE TABLE IF NOT EXISTS "User" (
  id serial PRIMARY KEY,
  username text NOT NULL,
  "passwordHash" text NOT NULL,
  role text NOT NULL DEFAULT 'worker',
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  "createdAt" timestamp(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);
CREATE UNIQUE INDEX IF NOT EXISTS "User_username_key" ON "User" (username);

CREATE TABLE IF NOT EXISTS transaction (
  id serial PRIMARY KEY,
  type text NOT NULL,
  date timestamp(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
  "supplierName" text,
  "destinationName" text,
  "supplierId" integer REFERENCES supplier(id) ON UPDATE CASCADE ON DELETE SET NULL,
  "destinationId" integer REFERENCES location(id) ON UPDATE CASCADE ON DELETE SET NULL,
  "workerId" integer REFERENCES worker(id) ON UPDATE CASCADE ON DELETE SET NULL,
  note text,
  "createdAt" timestamp(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
  "productId" integer REFERENCES product(id) ON UPDATE CASCADE ON DELETE SET NULL,
  "authorId" integer REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS transaction_date_idx ON transaction (date);
CREATE INDEX IF NOT EXISTS "transaction_supplierId_idx" ON transaction ("supplierId");

CREATE TABLE IF NOT EXISTS "TransactionItem" (
  id serial PRIMARY KEY,
  "transactionId" integer NOT NULL REFERENCES transaction(id) ON UPDATE CASCADE ON DELETE CASCADE,
  "productId" integer REFERENCES product(id) ON UPDATE CASCADE ON DELETE SET NULL,
  "productName" text NOT NULL,
  "productSku" text,
  delta integer NOT NULL
);
CREATE INDEX IF NOT EXISTS "TransactionItem_transactionId_idx" ON "TransactionItem" ("transactionId");
CREATE INDEX IF NOT EXISTS "TransactionItem_productId_idx" ON "TransactionItem" ("productId");

CREATE TABLE IF NOT EXISTS tool (
  id serial PRIMARY KEY,
  name text NOT NULL,
  "totalQuantity" integer NOT NULL DEFAULT 1,
  "availableQuantity" integer NOT NULL DEFAULT 1,
  deleted boolean NOT NULL DEFAULT false,
  "createdAt" timestamp(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
  "updatedAt" timestamp(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);

CREATE TABLE IF NOT EXISTS "ToolAssignment" (
  id serial PRIMARY KEY,
  "toolId" integer NOT NULL REFERENCES tool(id) ON UPDATE CASCADE ON DELETE CASCADE,
  "workerId" integer NOT NULL REFERENCES worker(id) ON UPDATE CASCADE ON DELETE CASCADE,
  quantity integer NOT NULL DEFAULT 1,
  "assignedAt" timestamp(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
  "returnedAt" timestamp(3)
);
CREATE INDEX IF NOT EXISTS "ToolAssignment_toolId_idx" ON "ToolAssignment" ("toolId");
CREATE INDEX IF NOT EXISTS "ToolAssignment_workerId_idx" ON "ToolAssignment" ("workerId");
