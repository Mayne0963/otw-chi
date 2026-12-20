CREATE TABLE "DeliveryRefundSubmission" (
    "confirmationId" TEXT NOT NULL,
    "chargeId" TEXT NOT NULL,
    "paymentIntentId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "livemode" BOOLEAN NOT NULL,
    "requestedById" TEXT NOT NULL,
    "stripeRefundId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DeliveryRefundSubmission_pkey" PRIMARY KEY ("confirmationId")
);
CREATE UNIQUE INDEX "DeliveryRefundSubmission_chargeId_key" ON "DeliveryRefundSubmission"("chargeId");
CREATE UNIQUE INDEX "DeliveryRefundSubmission_paymentIntentId_key" ON "DeliveryRefundSubmission"("paymentIntentId");
CREATE UNIQUE INDEX "DeliveryRefundSubmission_stripeRefundId_key" ON "DeliveryRefundSubmission"("stripeRefundId");
ALTER TABLE "DeliveryRefundSubmission" ADD CONSTRAINT "DeliveryRefundSubmission_confirmationId_fkey"
    FOREIGN KEY ("confirmationId") REFERENCES "OrderConfirmation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
