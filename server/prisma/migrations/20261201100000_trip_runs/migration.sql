-- Punctuality: one row per operated run, with scheduled and actual times.
-- On-time performance (OTP) on the staff dashboard is computed from these.

-- CreateEnum
CREATE TYPE "TripRunStatus" AS ENUM ('COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "TripRun" (
    "id" SERIAL NOT NULL,
    "organizationId" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.current_org', true), ''))::integer,
    "routeId" INTEGER NOT NULL,
    "slotId" INTEGER,
    "busId" INTEGER,
    "driverId" INTEGER,
    "direction" "RideDirection" NOT NULL DEFAULT 'PICKUP',
    "status" "TripRunStatus" NOT NULL DEFAULT 'COMPLETED',
    "scheduledStart" TIMESTAMP(3) NOT NULL,
    "actualStart" TIMESTAMP(3),
    "scheduledArrival" TIMESTAMP(3) NOT NULL,
    "actualArrival" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TripRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TripRun_organizationId_scheduledStart_idx" ON "TripRun"("organizationId", "scheduledStart");

-- CreateIndex
CREATE INDEX "TripRun_organizationId_routeId_scheduledStart_idx" ON "TripRun"("organizationId", "routeId", "scheduledStart");

-- AddForeignKey
ALTER TABLE "TripRun" ADD CONSTRAINT "TripRun_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripRun" ADD CONSTRAINT "TripRun_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "Route"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripRun" ADD CONSTRAINT "TripRun_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "PickupSlot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripRun" ADD CONSTRAINT "TripRun_busId_fkey" FOREIGN KEY ("busId") REFERENCES "Bus"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripRun" ADD CONSTRAINT "TripRun_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── Tenant isolation (see 20261030130000_enforce_tenant_isolation) ─────────
ALTER TABLE "TripRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TripRun" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "TripRun"
  USING ("organizationId" = NULLIF(current_setting('app.current_org', true), '')::integer)
  WITH CHECK ("organizationId" = NULLIF(current_setting('app.current_org', true), '')::integer);

CREATE TRIGGER same_tenant BEFORE INSERT OR UPDATE ON "TripRun"
  FOR EACH ROW EXECUTE FUNCTION enforce_same_tenant(
    'routeId', 'Route', 'slotId', 'PickupSlot', 'busId', 'Bus', 'driverId', 'Driver');
