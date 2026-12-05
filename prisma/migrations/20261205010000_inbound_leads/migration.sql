-- CreateTable
CREATE TABLE IF NOT EXISTS "inbound_leads" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "email_hash" CHAR(64) NOT NULL,
    "name" TEXT,
    "source" TEXT NOT NULL DEFAULT 'playground',
    "summary" TEXT NOT NULL DEFAULT '{}',
    "marketing_opt_in" BOOLEAN NOT NULL DEFAULT false,
    "origin_lead_id" INTEGER,
    "variant" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inbound_leads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "inbound_leads_email_hash_key" ON "inbound_leads"("email_hash");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "inbound_leads_created_at_idx" ON "inbound_leads"("created_at");
