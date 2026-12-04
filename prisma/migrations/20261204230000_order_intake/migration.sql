-- Migración aditiva e idempotente: pedidos MIDAS (pago, comprobante, brief y trazabilidad comercial).
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "priceUsd" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "provider" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "customerEmail" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "payerRef" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "brief" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "coupon" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "leadId" INTEGER;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "variant" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "opsNotifiedAt" TIMESTAMP(3);
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "activatedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX IF NOT EXISTS "Order_tokenHash_key" ON "Order"("tokenHash");
CREATE INDEX IF NOT EXISTS "Order_status_createdAt_idx" ON "Order"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "Order_customerEmail_idx" ON "Order"("customerEmail");
