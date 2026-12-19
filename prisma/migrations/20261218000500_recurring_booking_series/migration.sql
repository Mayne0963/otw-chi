CREATE TABLE "RecurringBookingSeries" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sourceRequestId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "serviceType" "ServiceType" NOT NULL,
    "addresses" TEXT[] NOT NULL,
    "intervalDays" INTEGER NOT NULL,
    "timeZone" TEXT NOT NULL,
    "firstLocalTime" TEXT NOT NULL,
    "canceledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RecurringBookingSeries_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "RecurringBookingOccurrence" (
    "id" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "deliveryRequestId" TEXT,
    CONSTRAINT "RecurringBookingOccurrence_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RecurringBookingSeries_userId_idempotencyKey_key" ON "RecurringBookingSeries"("userId", "idempotencyKey");
CREATE INDEX "RecurringBookingSeries_userId_createdAt_idx" ON "RecurringBookingSeries"("userId", "createdAt");
CREATE UNIQUE INDEX "RecurringBookingOccurrence_deliveryRequestId_key" ON "RecurringBookingOccurrence"("deliveryRequestId");
CREATE UNIQUE INDEX "RecurringBookingOccurrence_seriesId_scheduledAt_key" ON "RecurringBookingOccurrence"("seriesId", "scheduledAt");
ALTER TABLE "RecurringBookingOccurrence" ADD CONSTRAINT "RecurringBookingOccurrence_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "RecurringBookingSeries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecurringBookingSeries" ADD CONSTRAINT "RecurringBookingSeries_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RecurringBookingSeries" ADD CONSTRAINT "RecurringBookingSeries_sourceRequestId_fkey" FOREIGN KEY ("sourceRequestId") REFERENCES "DeliveryRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RecurringBookingOccurrence" ADD CONSTRAINT "RecurringBookingOccurrence_deliveryRequestId_fkey" FOREIGN KEY ("deliveryRequestId") REFERENCES "DeliveryRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
