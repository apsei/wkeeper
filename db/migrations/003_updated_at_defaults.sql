-- Tables created by Prisma had no database default for "updatedAt" (Prisma filled it).
-- Raw SQL inserts rely on the default now.
ALTER TABLE product ALTER COLUMN "updatedAt" SET DEFAULT (now() AT TIME ZONE 'UTC');
ALTER TABLE tool ALTER COLUMN "updatedAt" SET DEFAULT (now() AT TIME ZONE 'UTC');
