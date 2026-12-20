CREATE TABLE "ScheduledBookingCapacity" (
    "id" INTEGER NOT NULL,
    "revision" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "ScheduledBookingCapacity_pkey" PRIMARY KEY ("id")
);
INSERT INTO "ScheduledBookingCapacity" ("id") VALUES (1);
CREATE INDEX "DeliveryRequest_isScheduled_status_scheduledFor_idx"
    ON "DeliveryRequest"("isScheduled", "status", "scheduledFor");
