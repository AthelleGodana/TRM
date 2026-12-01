-- Drivers record runs with "Start run"; a run is recorded at most once a
-- day, even if the button is pressed twice.
CREATE UNIQUE INDEX "TripRun_slotId_scheduledStart_key" ON "TripRun"("slotId", "scheduledStart");
