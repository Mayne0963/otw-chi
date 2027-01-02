-- Additive only. Existing rows and columns are not changed.

ALTER TYPE "DriverComplianceKind" ADD VALUE IF NOT EXISTS 'IDENTITY';
ALTER TYPE "DriverComplianceKind" ADD VALUE IF NOT EXISTS 'VEHICLE_CONDITION';
ALTER TYPE "DriverComplianceKind" ADD VALUE IF NOT EXISTS 'CONFIDENTIALITY';
ALTER TYPE "DriverComplianceKind" ADD VALUE IF NOT EXISTS 'CONDUCT';
ALTER TYPE "DriverComplianceKind" ADD VALUE IF NOT EXISTS 'SERVICE_EVALUATION';

CREATE TABLE "OtwConfigVersion" (
    "version" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OtwConfigVersion_pkey" PRIMARY KEY ("version")
);

CREATE TABLE "OtwAuditEvent" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "subjectType" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "reason" TEXT,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OtwAuditEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ServiceQuote" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "userId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "serviceType" "ServiceType" NOT NULL,
    "configVersion" INTEGER NOT NULL,
    "customerEstimateCents" INTEGER,
    "priceCents" INTEGER NOT NULL,
    "floorCents" INTEGER NOT NULL,
    "input" JSONB NOT NULL,
    "lines" JSONB NOT NULL,
    "economics" JSONB NOT NULL,
    "customerNote" TEXT,
    "overrideReason" TEXT,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT NOT NULL,
    "decidedAt" TIMESTAMP(3),
    "creditsCents" INTEGER NOT NULL DEFAULT 0,
    "dueCents" INTEGER,
    "completedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "actuals" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceQuote_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MayneCreditLot" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "originalCents" INTEGER NOT NULL,
    "remainingCents" INTEGER NOT NULL,
    "issuanceCollectedCents" INTEGER NOT NULL,
    "issuanceValueCents" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "expiryNoticeAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MayneCreditLot_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MayneCreditOperation" (
    "key" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "requestedCents" INTEGER NOT NULL,
    "appliedCents" INTEGER NOT NULL,
    "collectedCents" INTEGER,
    "reference" TEXT,
    "reason" TEXT,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MayneCreditOperation_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "MayneCreditEntry" (
    "id" TEXT NOT NULL,
    "operationKey" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MayneCreditEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ExtendAccount" (
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "approvedLimitCents" INTEGER NOT NULL DEFAULT 0,
    "identityVerifiedAt" TIMESTAMP(3),
    "addressVerifiedAt" TIMESTAMP(3),
    "backupPaymentVerifiedAt" TIMESTAMP(3),
    "standingApprovedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "reason" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExtendAccount_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "ExtendAdvance" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "openForUserId" TEXT,
    "quoteId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "ceilingCents" INTEGER NOT NULL,
    "category" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "purchase" JSONB,
    "merchandiseCents" INTEGER NOT NULL DEFAULT 0,
    "refundedCents" INTEGER NOT NULL DEFAULT 0,
    "serviceCents" INTEGER NOT NULL DEFAULT 0,
    "creditsCents" INTEGER NOT NULL DEFAULT 0,
    "collectedCents" INTEGER NOT NULL DEFAULT 0,
    "reconciledCents" INTEGER NOT NULL DEFAULT 0,
    "collectionKey" TEXT,
    "representativeId" TEXT,
    "customerApprovedAt" TIMESTAMP(3) NOT NULL,
    "approvedById" TEXT,
    "purchasedAt" TIMESTAMP(3),
    "collectedAt" TIMESTAMP(3),
    "reconciledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExtendAdvance_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CustomerPreference" (
    "userId" TEXT NOT NULL,
    "preferences" JSONB NOT NULL,
    "consentedAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerPreference_pkey" PRIMARY KEY ("userId")
);

CREATE INDEX "OtwAuditEvent_subjectType_subjectId_createdAt_idx" ON "OtwAuditEvent"("subjectType", "subjectId", "createdAt");
CREATE INDEX "OtwAuditEvent_createdAt_idx" ON "OtwAuditEvent"("createdAt");
CREATE UNIQUE INDEX "ServiceQuote_tokenHash_key" ON "ServiceQuote"("tokenHash");
CREATE UNIQUE INDEX "ServiceQuote_leadId_revision_key" ON "ServiceQuote"("leadId", "revision");
CREATE INDEX "ServiceQuote_userId_status_idx" ON "ServiceQuote"("userId", "status");
CREATE INDEX "ServiceQuote_createdAt_idx" ON "ServiceQuote"("createdAt");
CREATE UNIQUE INDEX "MayneCreditLot_sourceKey_key" ON "MayneCreditLot"("sourceKey");
CREATE INDEX "MayneCreditLot_userId_createdAt_idx" ON "MayneCreditLot"("userId", "createdAt");
CREATE INDEX "MayneCreditLot_expiresAt_idx" ON "MayneCreditLot"("expiresAt");
CREATE INDEX "MayneCreditOperation_userId_createdAt_idx" ON "MayneCreditOperation"("userId", "createdAt");
CREATE UNIQUE INDEX "MayneCreditEntry_operationKey_lotId_key" ON "MayneCreditEntry"("operationKey", "lotId");
CREATE INDEX "MayneCreditEntry_lotId_idx" ON "MayneCreditEntry"("lotId");
CREATE UNIQUE INDEX "ExtendAdvance_openForUserId_key" ON "ExtendAdvance"("openForUserId");
CREATE UNIQUE INDEX "ExtendAdvance_collectionKey_key" ON "ExtendAdvance"("collectionKey");
CREATE INDEX "ExtendAdvance_status_createdAt_idx" ON "ExtendAdvance"("status", "createdAt");
CREATE INDEX "ExtendAdvance_userId_createdAt_idx" ON "ExtendAdvance"("userId", "createdAt");

ALTER TABLE "ServiceQuote" ADD CONSTRAINT "ServiceQuote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MayneCreditLot" ADD CONSTRAINT "MayneCreditLot_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MayneCreditOperation" ADD CONSTRAINT "MayneCreditOperation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MayneCreditEntry" ADD CONSTRAINT "MayneCreditEntry_operationKey_fkey" FOREIGN KEY ("operationKey") REFERENCES "MayneCreditOperation"("key") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MayneCreditEntry" ADD CONSTRAINT "MayneCreditEntry_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "MayneCreditLot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ExtendAccount" ADD CONSTRAINT "ExtendAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ExtendAdvance" ADD CONSTRAINT "ExtendAdvance_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerPreference" ADD CONSTRAINT "CustomerPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A balance can never go below zero or above what was issued, whatever the application does.
ALTER TABLE "MayneCreditLot" ADD CONSTRAINT "MayneCreditLot_balance_check" CHECK ("remainingCents" >= 0 AND "remainingCents" <= "originalCents");
ALTER TABLE "ServiceQuote" ADD CONSTRAINT "ServiceQuote_amounts_check" CHECK ("priceCents" > 0 AND "creditsCents" >= 0 AND "creditsCents" <= "priceCents" AND ("dueCents" IS NULL OR "dueCents" >= 0));
ALTER TABLE "ExtendAdvance" ADD CONSTRAINT "ExtendAdvance_amounts_check" CHECK ("ceilingCents" > 0 AND "merchandiseCents" >= 0 AND "merchandiseCents" <= "ceilingCents" AND "refundedCents" >= 0 AND "refundedCents" <= "merchandiseCents" AND "collectedCents" >= 0 AND "reconciledCents" >= 0 AND "reconciledCents" <= "collectedCents");

CREATE TABLE "MembershipCreditReversal" (
    "invoiceId" TEXT NOT NULL,
    "userId" TEXT,
    "paidCents" INTEGER NOT NULL,
    "refundedCents" INTEGER NOT NULL DEFAULT 0,
    "disputedCents" INTEGER NOT NULL DEFAULT 0,
    "removedCents" INTEGER NOT NULL DEFAULT 0,
    "shortfallCents" INTEGER NOT NULL DEFAULT 0,
    "source" TEXT NOT NULL DEFAULT 'STRIPE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MembershipCreditReversal_pkey" PRIMARY KEY ("invoiceId")
);

CREATE TABLE "BusinessRoute" (
    "id" TEXT NOT NULL,
    "businessName" TEXT NOT NULL,
    "contactName" TEXT NOT NULL,
    "contactEmail" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "monthlyCents" INTEGER NOT NULL,
    "terms" JSONB NOT NULL,
    "configVersion" INTEGER NOT NULL,
    "unpaidTenthsPerVisit" INTEGER NOT NULL,
    "startsOn" TIMESTAMP(3) NOT NULL,
    "validation" JSONB NOT NULL,
    "overrideReason" TEXT,
    "createdById" TEXT NOT NULL,
    "activatedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessRoute_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BusinessRouteVisit" (
    "id" TEXT NOT NULL,
    "routeId" TEXT NOT NULL,
    "servedOn" TIMESTAMP(3) NOT NULL,
    "mileTenths" INTEGER NOT NULL,
    "minutes" INTEGER NOT NULL,
    "stops" INTEGER NOT NULL,
    "approvedMileTenths" INTEGER NOT NULL DEFAULT 0,
    "approvedMinutes" INTEGER NOT NULL DEFAULT 0,
    "approvedStops" INTEGER NOT NULL DEFAULT 0,
    "approvalNote" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessRouteVisit_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BusinessRouteInvoice" (
    "id" TEXT NOT NULL,
    "routeId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "lines" JSONB NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PREPARED',
    "livemode" BOOLEAN NOT NULL,
    "stripeInvoiceId" TEXT,
    "lastError" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessRouteInvoice_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "MembershipCreditReversal_shortfallCents_idx" ON "MembershipCreditReversal"("shortfallCents");
CREATE INDEX "BusinessRoute_status_idx" ON "BusinessRoute"("status");
CREATE INDEX "BusinessRouteVisit_routeId_servedOn_idx" ON "BusinessRouteVisit"("routeId", "servedOn");
CREATE UNIQUE INDEX "BusinessRouteInvoice_stripeInvoiceId_key" ON "BusinessRouteInvoice"("stripeInvoiceId");
CREATE UNIQUE INDEX "BusinessRouteInvoice_routeId_period_key" ON "BusinessRouteInvoice"("routeId", "period");
CREATE INDEX "BusinessRouteInvoice_status_idx" ON "BusinessRouteInvoice"("status");

ALTER TABLE "BusinessRouteVisit" ADD CONSTRAINT "BusinessRouteVisit_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "BusinessRoute"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BusinessRouteInvoice" ADD CONSTRAINT "BusinessRouteInvoice_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "BusinessRoute"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "MembershipCreditReversal" ADD CONSTRAINT "MembershipCreditReversal_amounts_check" CHECK ("paidCents" > 0 AND "refundedCents" >= 0 AND "disputedCents" >= 0 AND "removedCents" >= 0 AND "shortfallCents" >= 0);
-- Route invoices are sandbox only. Live billing needs its own reviewed migration.
ALTER TABLE "BusinessRouteInvoice" ADD CONSTRAINT "BusinessRouteInvoice_sandbox_check" CHECK ("livemode" = false AND "totalCents" > 0);
