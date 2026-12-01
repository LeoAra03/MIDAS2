CREATE TABLE "Order" (
  "id" TEXT NOT NULL, "publicRef" TEXT NOT NULL, "plan" TEXT NOT NULL,
  "maxFiles" INTEGER NOT NULL, "priceClp" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING', "tokenHash" TEXT,
  "usedFiles" INTEGER NOT NULL DEFAULT 0, "mpPreferenceId" TEXT,
  "mpPaymentId" TEXT, "paidAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Order_publicRef_key" ON "Order"("publicRef");
CREATE UNIQUE INDEX "Order_mpPaymentId_key" ON "Order"("mpPaymentId");
