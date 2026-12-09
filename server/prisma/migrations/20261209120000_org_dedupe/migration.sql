-- One organisation per name. "nameKey" is the name lower-cased with "&"
-- read as "and" and everything but letters and digits removed (keep in
-- step with orgNameKey() in src/services/orgName.service.js), so "USIU",
-- "Usiu" and "U.S.I.U." share one key.
ALTER TABLE "Organization" ADD COLUMN "nameKey" TEXT;
ALTER TABLE "Organization" ADD COLUMN "mergedIntoId" INTEGER;
ALTER TABLE "Organization" ADD COLUMN "mergedAt" TIMESTAMP(3);

-- Existing duplicates: the oldest organisation keeps the key; the others
-- keep NULL and are listed for a super admin to merge.
WITH keyed AS (
  SELECT id,
         lower(regexp_replace(replace("name", '&', 'and'), '[^a-zA-Z0-9]+', '', 'g')) AS key,
         row_number() OVER (
           PARTITION BY lower(regexp_replace(replace("name", '&', 'and'), '[^a-zA-Z0-9]+', '', 'g'))
           ORDER BY "createdAt", id
         ) AS rank
  FROM "Organization"
)
UPDATE "Organization" o
SET "nameKey" = keyed.key
FROM keyed
WHERE o.id = keyed.id AND keyed.rank = 1 AND keyed.key <> '';

CREATE UNIQUE INDEX "Organization_nameKey_key" ON "Organization"("nameKey");

-- Platform metrics (super admin dashboard) bucket these by time.
CREATE INDEX "RefreshToken_createdAt_idx" ON "RefreshToken"("createdAt");
CREATE INDEX "User_createdAt_idx" ON "User"("createdAt");
CREATE INDEX "GpsLog_recordedAt_idx" ON "GpsLog"("recordedAt");
CREATE INDEX "Payment_status_paidAt_idx" ON "Payment"("status", "paidAt");
CREATE INDEX "TripRun_scheduledStart_idx" ON "TripRun"("scheduledStart");
