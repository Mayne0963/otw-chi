CREATE TYPE "FleetMaintenanceOutcome" AS ENUM ('COMPLETED', 'CANCELED');

CREATE TABLE "FleetMaintenanceWindow" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "vehicleId" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recordedById" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "outcome" "FleetMaintenanceOutcome",
    "actualCostCents" INTEGER,
    CONSTRAINT "FleetMaintenanceWindow_valid_range" CHECK ("endsAt" > "startsAt"),
    CONSTRAINT "FleetMaintenanceWindow_valid_closure" CHECK (
        ("closedAt" IS NULL) = ("outcome" IS NULL) AND ("closedById" IS NULL) = ("outcome" IS NULL)
    ),
    CONSTRAINT "FleetMaintenanceWindow_valid_cost" CHECK (
        "actualCostCents" IS NULL OR ("outcome" IS NOT NULL AND "outcome" = 'COMPLETED' AND "actualCostCents" >= 0)
    ),
    CONSTRAINT "FleetMaintenanceWindow_vehicleId_fkey"
        FOREIGN KEY ("vehicleId") REFERENCES "FleetVehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "FleetMaintenanceWindow_vehicleId_startsAt_endsAt_idx"
    ON "FleetMaintenanceWindow"("vehicleId", "startsAt", "endsAt");
