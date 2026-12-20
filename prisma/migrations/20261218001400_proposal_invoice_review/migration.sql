ALTER TABLE "BusinessMembershipInvoiceRequest" ADD COLUMN "sourceLeadId" TEXT;
CREATE UNIQUE INDEX "BusinessMembershipInvoiceRequest_sourceLeadId_key" ON "BusinessMembershipInvoiceRequest"("sourceLeadId");
ALTER TABLE "BusinessMembershipInvoiceRequest" ADD CONSTRAINT "BusinessMembershipInvoiceRequest_sourceLeadId_fkey" FOREIGN KEY ("sourceLeadId") REFERENCES "OtwLead"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
