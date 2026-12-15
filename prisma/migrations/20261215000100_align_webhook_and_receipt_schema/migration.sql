-- AlterTable
ALTER TABLE "StripeWebhookEvent" ADD COLUMN     "error" TEXT,
ADD COLUMN     "processedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "_ReceiptAuditToReceiptVerification" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_ReceiptAuditToReceiptVerification_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE INDEX "_ReceiptAuditToReceiptVerification_B_index" ON "_ReceiptAuditToReceiptVerification"("B");

-- AddForeignKey
ALTER TABLE "_ReceiptAuditToReceiptVerification" ADD CONSTRAINT "_ReceiptAuditToReceiptVerification_A_fkey" FOREIGN KEY ("A") REFERENCES "ReceiptAudit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ReceiptAuditToReceiptVerification" ADD CONSTRAINT "_ReceiptAuditToReceiptVerification_B_fkey" FOREIGN KEY ("B") REFERENCES "ReceiptVerification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
