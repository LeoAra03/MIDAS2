-- W4: backfill idempotente de órdenes históricas con alias `suelto` (= `p05` en server/catalog.ts:
-- USD 5 / $4.990 CLP) que quedaron con "priceUsd" = 0. No altera CLP, estado ni montos USD ya cargados.
UPDATE "Order"
SET "priceUsd" = 5
WHERE "plan" = 'suelto'
  AND "priceUsd" = 0
  AND "priceClp" = 4990;
