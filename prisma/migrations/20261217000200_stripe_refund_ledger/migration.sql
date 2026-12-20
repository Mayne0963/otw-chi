CREATE TABLE "StripeRefund" (
    "stripeAccountId" TEXT NOT NULL,
    "livemode" BOOLEAN NOT NULL,
    "stripeRefundId" TEXT NOT NULL,
    "chargeId" TEXT,
    "paymentIntentId" TEXT,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "balanceTransactionId" TEXT,
    "failureBalanceTransactionId" TEXT,
    "stripeCreatedAt" TIMESTAMP(3) NOT NULL,
    "lastStripeEventAt" TIMESTAMP(3) NOT NULL,
    "lastStripeEventId" TEXT NOT NULL,

    CONSTRAINT "StripeRefund_pkey" PRIMARY KEY ("stripeAccountId","livemode","stripeRefundId")
);

CREATE INDEX "StripeRefund_paymentIntentId_idx" ON "StripeRefund"("paymentIntentId");
CREATE INDEX "StripeRefund_chargeId_idx" ON "StripeRefund"("chargeId");
CREATE INDEX "StripeRefund_reporting_idx" ON "StripeRefund"("stripeAccountId", "livemode", "currency", "status", "stripeCreatedAt");
