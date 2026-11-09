CREATE TYPE "JobStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED', 'EXPIRED', 'DELETED');
CREATE TABLE "jobs" (
  "id" UUID NOT NULL,
  "operation" TEXT NOT NULL DEFAULT 'compress-pdf',
  "token_hash" CHAR(64) NOT NULL,
  "input_key" TEXT NOT NULL,
  "output_key" TEXT,
  "output_name" TEXT NOT NULL,
  "input_bytes" INTEGER NOT NULL,
  "status" "JobStatus" NOT NULL DEFAULT 'QUEUED',
  "error_code" TEXT,
  "processing_ms" INTEGER,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "jobs_input_key_key" ON "jobs"("input_key");
CREATE UNIQUE INDEX "jobs_output_key_key" ON "jobs"("output_key");
CREATE INDEX "jobs_expires_at_status_idx" ON "jobs"("expires_at", "status");
