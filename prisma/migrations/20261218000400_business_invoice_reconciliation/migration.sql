ALTER TABLE "BusinessMembershipInvoiceDelivery"
    ADD COLUMN "providerPaidCents" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "reconciledAt" TIMESTAMP(3);
ALTER TABLE "PaymentTransaction" ADD COLUMN "businessInvoiceRequestId" TEXT;
CREATE INDEX "PaymentTransaction_businessInvoiceRequestId_idx" ON "PaymentTransaction"("businessInvoiceRequestId");
ALTER TABLE "PaymentTransaction" ADD CONSTRAINT "PaymentTransaction_businessInvoiceRequestId_fkey"
    FOREIGN KEY ("businessInvoiceRequestId") REFERENCES "BusinessMembershipInvoiceDelivery"("invoiceRequestId")
    ON DELETE RESTRICT ON UPDATE CASCADE;
