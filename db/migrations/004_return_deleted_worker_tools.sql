-- Deleting a worker is a soft delete, and before this fix active tool assignments of a
-- deleted worker were left open: the tools stayed "issued" (availableQuantity never grew
-- back) and could not be returned from the UI. Close those assignments and put the
-- quantities back in stock. Safe to run on a clean database (no matching rows = no-op).
WITH released AS (
  SELECT ta."toolId", SUM(ta.quantity)::int AS qty
    FROM "ToolAssignment" ta
    JOIN worker w ON w.id = ta."workerId"
   WHERE w.deleted = true
     AND ta."returnedAt" IS NULL
   GROUP BY ta."toolId"
),
closed AS (
  UPDATE "ToolAssignment" ta
     SET "returnedAt" = now() AT TIME ZONE 'UTC'
    FROM worker w
   WHERE w.id = ta."workerId"
     AND w.deleted = true
     AND ta."returnedAt" IS NULL
  RETURNING ta.id
)
UPDATE tool t
   SET "availableQuantity" = LEAST(t."totalQuantity", t."availableQuantity" + r.qty),
       "updatedAt" = now() AT TIME ZONE 'UTC'
  FROM released r
 WHERE t.id = r."toolId";
