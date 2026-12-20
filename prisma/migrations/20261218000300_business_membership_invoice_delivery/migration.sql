CREATE TABLE "BusinessMembershipInvoiceDelivery" (
    "invoiceRequestId" TEXT NOT NULL,
    "agreementId" TEXT NOT NULL,
    "stripeInvoiceId" TEXT NOT NULL,
    "stripeCustomerId" TEXT NOT NULL,
    "livemode" BOOLEAN NOT NULL,
    "requestedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),
    CONSTRAINT "BusinessMembershipInvoiceDelivery_pkey" PRIMARY KEY ("invoiceRequestId")
);
CREATE UNIQUE INDEX "BusinessMembershipInvoiceDelivery_agreementId_key" ON "BusinessMembershipInvoiceDelivery"("agreementId");
CREATE UNIQUE INDEX "BusinessMembershipInvoiceDelivery_stripeInvoiceId_key" ON "BusinessMembershipInvoiceDelivery"("stripeInvoiceId");
ALTER TABLE "BusinessMembershipInvoiceDelivery" ADD CONSTRAINT "BusinessMembershipInvoiceDelivery_invoiceRequestId_fkey"
    FOREIGN KEY ("invoiceRequestId") REFERENCES "BusinessMembershipInvoiceRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BusinessMembershipInvoiceDelivery" ADD CONSTRAINT "BusinessMembershipInvoiceDelivery_agreementId_fkey"
    FOREIGN KEY ("agreementId") REFERENCES "BusinessMembershipAgreement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
