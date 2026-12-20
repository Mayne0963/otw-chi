ALTER TABLE "ContactMessage" ADD COLUMN "admissionSource" TEXT;
CREATE INDEX "ContactMessage_admissionSource_createdAt_idx" ON "ContactMessage"("admissionSource", "createdAt");
CREATE INDEX "ContactMessage_email_createdAt_idx" ON "ContactMessage"("email", "createdAt");
