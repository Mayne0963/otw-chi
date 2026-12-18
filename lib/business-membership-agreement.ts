import { createHash } from 'node:crypto';
import type { BusinessMembershipAgreement, Prisma } from '@prisma/client';
import { z } from 'zod';
import { getPrisma } from '@/lib/db';
import { getBusinessMembershipInvoicePlanConfig } from '@/lib/business-membership-invoice';
import { businessStripeDraftAmount } from '@/lib/business-membership-invoice-draft';

export function businessAgreementTestMode() {
  return process.env.VERCEL_ENV !== 'production' || process.env.OTW_SYNTHETIC_STAGING === 'true';
}

export function businessAgreementsActive() {
  return process.env.OTW_BUSINESS_AGREEMENTS_ACTIVE === 'true' &&
    (!businessAgreementTestMode() || process.env.OTW_STAGING_BUSINESS_AGREEMENTS === 'true');
}

const positiveInt = z.coerce.number().int().min(1).max(2147483647);
const agreementSchema = z.object({
  terms: z.string().trim().min(1).max(20000),
  termMonths: positiveInt,
  expiresOn: z.iso.date(),
  monthlyAmount: z.string().trim().optional(),
  monthlyLimit: z.union([z.literal(''), positiveInt]).optional(),
  serviceUnit: z.string().trim().max(80).optional(),
});
const acceptanceSchema = z.object({
  version: positiveInt,
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  signerName: z.string().trim().min(1).max(120),
  consent: z.literal('on'),
});

function parseUsdCents(value: string | undefined) {
  if (!value || !/^\d{1,8}(\.\d{1,2})?$/.test(value)) return null;
  const [dollars, decimals = ''] = value.split('.');
  const cents = Number(dollars) * 100 + Number(decimals.padEnd(2, '0'));
  return cents > 0 && cents <= 2147483647 ? cents : null;
}

function agreementDigest(snapshot: Pick<BusinessMembershipAgreement,
  'invoiceRequestId' | 'testMode' | 'ownerUserId' | 'businessLegalName' | 'planName' | 'monthlyAmountCents' |
  'termMonths' | 'monthlyLimit' | 'serviceUnit' | 'terms' | 'expiresAt'>, version: number) {
  return createHash('sha256').update(JSON.stringify([
    snapshot.invoiceRequestId, snapshot.testMode, snapshot.ownerUserId, snapshot.businessLegalName, snapshot.planName,
    snapshot.monthlyAmountCents, snapshot.termMonths, snapshot.monthlyLimit, snapshot.serviceUnit,
    snapshot.terms, snapshot.expiresAt.toISOString(), version,
  ])).digest('hex');
}

export function businessAgreementDigestMatches(agreement: BusinessMembershipAgreement) {
  return agreementDigest(agreement, agreement.version) === agreement.digest;
}

async function lockRequest(tx: Prisma.TransactionClient, invoiceRequestId: string) {
  await tx.$queryRaw`SELECT id FROM "BusinessMembershipInvoiceRequest" WHERE id = ${invoiceRequestId} FOR UPDATE`;
  return tx.businessMembershipInvoiceRequest.findUnique({
    where: { id: invoiceRequestId },
    select: {
      id: true, userId: true, planName: true, businessLegalName: true,
      status: true, invoiceWorkflowType: true, stripeInvoiceId: true,
    },
  });
}

function latestAgreement(tx: Prisma.TransactionClient, invoiceRequestId: string, testMode: boolean) {
  return tx.businessMembershipAgreement.findFirst({
    where: { invoiceRequestId, testMode }, orderBy: { version: 'desc' },
  });
}

export async function publishBusinessAgreement(requestId: string, adminId: string, values: unknown) {
  if (!businessAgreementsActive()) return 'disabled';
  const parsed = agreementSchema.safeParse(values);
  if (!parsed.success) return 'invalid';

  const { termMonths, terms, expiresOn, monthlyAmount, monthlyLimit, serviceUnit } = parsed.data;
  const expiresAt = new Date(`${expiresOn}T23:59:59.999Z`);
  if (expiresAt.getTime() <= Date.now()) return 'invalid';
  const testMode = businessAgreementTestMode();
  return getPrisma().$transaction(async (tx) => {
    const request = await lockRequest(tx, requestId);
    if (!request?.userId || request.status !== 'CONVERTED' ||
        (request.invoiceWorkflowType !== 'MANUAL' &&
        !(request.invoiceWorkflowType === 'STRIPE_DRAFT_READY' && request.stripeInvoiceId))) return 'unavailable';

    const fixedAmount = businessStripeDraftAmount(request.planName);
    const plan = getBusinessMembershipInvoicePlanConfig(request.planName);
    const monthlyAmountCents = fixedAmount ?? parseUsdCents(monthlyAmount);
    if (!monthlyAmountCents || (!fixedAmount && (!monthlyLimit || !serviceUnit ||
        (plan.amountCents !== null && monthlyAmountCents < plan.amountCents)))) return 'invalid';

    const previous = await latestAgreement(tx, requestId, testMode);
    if (previous?.acceptedAt) return 'accepted';
    const termsSnapshot = {
      invoiceRequestId: request.id, testMode,
      ownerUserId: request.userId, businessLegalName: request.businessLegalName,
      planName: request.planName, monthlyAmountCents, termMonths,
      monthlyLimit: fixedAmount ? null : Number(monthlyLimit), serviceUnit: fixedAmount ? null : serviceUnit ?? null,
      terms, expiresAt,
    };
    const digestFor = (version: number) => agreementDigest(termsSnapshot, version);
    if (previous && !previous.withdrawnAt && previous.digest === digestFor(previous.version)) return 'published';

    const version = (previous?.version ?? 0) + 1;
    await tx.businessMembershipAgreement.create({
      data: { ...termsSnapshot, version, digest: digestFor(version), publishedByUserId: adminId },
    });
    return 'published';
  }, { isolationLevel: 'ReadCommitted' });
}

export async function acceptBusinessAgreement(requestId: string, userId: string, values: unknown) {
  if (!businessAgreementsActive()) return 'disabled';
  const parsed = acceptanceSchema.safeParse(values);
  if (!parsed.success) return 'invalid';
  const testMode = businessAgreementTestMode();

  return getPrisma().$transaction(async (tx) => {
    const request = await lockRequest(tx, requestId);
    if (request?.userId !== userId || request.status !== 'CONVERTED') return 'unavailable';

    const agreement = await latestAgreement(tx, requestId, testMode);
    if (!agreement || agreement.ownerUserId !== userId ||
        agreement.version !== parsed.data.version || agreement.digest !== parsed.data.digest ||
        !businessAgreementDigestMatches(agreement)) return 'stale';
    if (agreement.acceptedAt) return agreement.acceptedByUserId === userId ? 'accepted' : 'unavailable';
    if (agreement.withdrawnAt || agreement.expiresAt.getTime() <= Date.now()) return 'stale';

    await tx.businessMembershipAgreement.update({
      where: { id: agreement.id },
      data: { acceptedAt: new Date(), acceptedByUserId: userId, signerName: parsed.data.signerName },
    });
    return 'accepted';
  }, { isolationLevel: 'ReadCommitted' });
}

export async function withdrawBusinessAgreement(requestId: string, adminId: string, digest: string) {
  const testMode = businessAgreementTestMode();
  return getPrisma().$transaction(async (tx) => {
    await lockRequest(tx, requestId);
    const agreement = await latestAgreement(tx, requestId, testMode);
    if (!agreement || agreement.digest !== digest || agreement.acceptedAt) return 'stale';
    if (!agreement.withdrawnAt) await tx.businessMembershipAgreement.update({
      where: { id: agreement.id }, data: { withdrawnAt: new Date(), withdrawnByUserId: adminId },
    });
    return 'withdrawn';
  }, { isolationLevel: 'ReadCommitted' });
}
