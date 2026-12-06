ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "authEmail" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "passwordHash" TEXT;
CREATE INDEX IF NOT EXISTS "Order_authEmail_idx" ON "Order"("authEmail");
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "order_id" UUID;
CREATE INDEX IF NOT EXISTS "jobs_order_id_idx" ON "jobs"("order_id");
