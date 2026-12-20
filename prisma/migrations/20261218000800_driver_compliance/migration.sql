CREATE TYPE "DriverComplianceKind" AS ENUM ('LICENSE', 'BACKGROUND_REVIEW', 'TRAINING');

CREATE TABLE "DriverComplianceReview" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "kind" "DriverComplianceKind" NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedById" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    CONSTRAINT "DriverComplianceReview_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DriverComplianceReview_valid_period" CHECK ("expiresAt" > "verifiedAt"),
    CONSTRAINT "DriverComplianceReview_revocation_actor" CHECK (
        ("revokedAt" IS NULL) = ("revokedById" IS NULL)
    ),
    CONSTRAINT "DriverComplianceReview_driverId_fkey"
        FOREIGN KEY ("driverId") REFERENCES "DriverProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "DriverComplianceReview_driverId_kind_expiresAt_idx"
    ON "DriverComplianceReview"("driverId", "kind", "expiresAt");

CREATE UNIQUE INDEX "DriverComplianceReview_one_active_kind"
    ON "DriverComplianceReview"("driverId", "kind") WHERE "revokedAt" IS NULL;
