CREATE TABLE "BusinessMembershipAgreement" (
    "id" TEXT NOT NULL,
    "invoiceRequestId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "testMode" BOOLEAN NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "businessLegalName" TEXT NOT NULL,
    "planName" TEXT NOT NULL,
    "monthlyAmountCents" INTEGER NOT NULL,
    "termMonths" INTEGER NOT NULL,
    "monthlyLimit" INTEGER,
    "serviceUnit" TEXT,
    "terms" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "publishedByUserId" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawnAt" TIMESTAMP(3),
    "withdrawnByUserId" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "acceptedByUserId" TEXT,
    "signerName" TEXT,
    CONSTRAINT "BusinessMembershipAgreement_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BusinessMembershipAgreement_request_mode_version_key"
    ON "BusinessMembershipAgreement"("invoiceRequestId", "testMode", "version");
ALTER TABLE "BusinessMembershipAgreement" ADD CONSTRAINT "BusinessMembershipAgreement_invoiceRequestId_fkey"
    FOREIGN KEY ("invoiceRequestId") REFERENCES "BusinessMembershipInvoiceRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
