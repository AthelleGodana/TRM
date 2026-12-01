-- Production M-Pesa: record what each payment is for, who paid, Daraja's
-- identifiers and result, and make checkout and receipt numbers unique so
-- a callback can never credit the same transaction twice.

-- AlterTable
ALTER TABLE "Payment"
  ADD COLUMN "tier" "Tier",
  ADD COLUMN "phoneNumber" TEXT,
  ADD COLUMN "merchantRequestId" TEXT,
  ADD COLUMN "resultCode" INTEGER,
  ADD COLUMN "resultDesc" TEXT,
  ADD COLUMN "paidAt" TIMESTAMP(3),
  ADD COLUMN "lastCheckedAt" TIMESTAMP(3),
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Replace the plain lookup index with a unique one.
DROP INDEX IF EXISTS "Payment_checkoutRequestId_idx";
CREATE UNIQUE INDEX "Payment_checkoutRequestId_key" ON "Payment"("checkoutRequestId");
CREATE UNIQUE INDEX "Payment_mpesaReceipt_key" ON "Payment"("mpesaReceipt");

-- The reconcile job looks up pending payments by age.
CREATE INDEX "Payment_status_createdAt_idx" ON "Payment"("status", "createdAt");
