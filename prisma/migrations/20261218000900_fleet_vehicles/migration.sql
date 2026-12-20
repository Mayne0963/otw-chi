CREATE TYPE "FleetVehicleStatus" AS ENUM ('AVAILABLE', 'MAINTENANCE', 'RETIRED');

CREATE TABLE "FleetVehicle" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "status" "FleetVehicleStatus" NOT NULL DEFAULT 'AVAILABLE',
    "driverId" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "FleetVehicle_driverId_fkey"
        FOREIGN KEY ("driverId") REFERENCES "DriverProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "FleetVehicle_code_key" ON "FleetVehicle"("code");
CREATE UNIQUE INDEX "FleetVehicle_driverId_key" ON "FleetVehicle"("driverId");

CREATE TABLE "FleetVehicleChange" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "vehicleId" TEXT NOT NULL,
    "driverId" TEXT,
    "status" "FleetVehicleStatus" NOT NULL,
    "revision" INTEGER NOT NULL,
    "actorId" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FleetVehicleChange_vehicleId_fkey"
        FOREIGN KEY ("vehicleId") REFERENCES "FleetVehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "FleetVehicleChange_vehicleId_revision_key" ON "FleetVehicleChange"("vehicleId", "revision");

ALTER TABLE "DriverAssignment" ADD COLUMN "fleetVehicleId" TEXT;
ALTER TABLE "DriverAssignment" ADD CONSTRAINT "DriverAssignment_fleetVehicleId_fkey"
    FOREIGN KEY ("fleetVehicleId") REFERENCES "FleetVehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "DriverAssignment_fleetVehicleId_idx" ON "DriverAssignment"("fleetVehicleId");
