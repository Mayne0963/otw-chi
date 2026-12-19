CREATE TABLE "DriverAvailabilityWindow" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdByUserId" TEXT NOT NULL,
    "withdrawnAt" TIMESTAMP(3),
    "withdrawnByUserId" TEXT,
    CONSTRAINT "DriverAvailabilityWindow_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DriverAvailabilityWindow_valid_range" CHECK ("endsAt" > "startsAt"),
    CONSTRAINT "DriverAvailabilityWindow_withdrawal_actor" CHECK (
        ("withdrawnAt" IS NULL) = ("withdrawnByUserId" IS NULL)
    ),
    CONSTRAINT "DriverAvailabilityWindow_driverId_fkey"
        FOREIGN KEY ("driverId") REFERENCES "DriverProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "DriverAvailabilityWindow_driverId_startsAt_endsAt_idx"
    ON "DriverAvailabilityWindow"("driverId", "startsAt", "endsAt");
