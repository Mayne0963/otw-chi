CREATE TABLE "BookingAcknowledgement" (
    "requestId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "firstAttemptAt" TIMESTAMP(3),
    "providerMessageId" TEXT,
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),
    CONSTRAINT "BookingAcknowledgement_pkey" PRIMARY KEY ("requestId"),
    CONSTRAINT "BookingAcknowledgement_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "DeliveryRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "BookingAcknowledgement_status_availableAt_idx" ON "BookingAcknowledgement"("status", "availableAt");
