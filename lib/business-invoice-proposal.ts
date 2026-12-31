import 'server-only';
import type { BusinessMembershipInvoiceRequest, Prisma } from '@prisma/client';
import { getPrisma } from '@/lib/db';
import { readPreliminaryProposal } from '@/lib/preliminary-proposals';

export class ProposalReviewError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type Intake = Prisma.BusinessMembershipInvoiceRequestUncheckedCreateInput;
const fields = [
  'userId', 'planName', 'businessLegalName', 'employeeCount', 'primaryBusinessStreetAddress',
  'primaryBusinessCity', 'primaryBusinessStateProvince', 'primaryBusinessPostalCode', 'primaryBusinessCountry',
  'industryType', 'primaryContactFullName', 'primaryContactEmail', 'primaryContactPhone', 'businessWebsiteUrl', 'taxIdVatNumber',
] as const;

function sameIntake(saved: BusinessMembershipInvoiceRequest, input: Intake) {
  return fields.every(key => (saved[key] ?? null) === (input[key] ?? null));
}

/** Lookup can return a saved response before a repeat address-provider request. */
export async function proposalInvoiceIntake(input: Intake, mode: 'lookup' | 'create') {
  const prisma = getPrisma();
  const sourceLeadId = input.sourceLeadId;
  if (!sourceLeadId) {
    if (mode !== 'create') return null;
    const email = input.primaryContactEmail.toLowerCase();
    return prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'invoice-request:' + email}, 0))`;
      const recent = await tx.businessMembershipInvoiceRequest.findMany({
        where: { sourceLeadId: null, primaryContactEmail: { equals: email, mode: 'insensitive' }, createdAt: { gt: new Date(Date.now() - 3_600_000) } },
        orderBy: { createdAt: 'desc' }, take: 5,
      });
      const repeat = recent.find(row => row.status === 'PENDING' && sameIntake(row, input));
      if (repeat) return repeat;
      if (recent.length >= 5) throw new ProposalReviewError(429, 'Too many requests were sent recently. Please try again in an hour.');
      return tx.businessMembershipInvoiceRequest.create({ data: input });
    });
  }
  if (!input.userId) throw new ProposalReviewError(401, 'Sign in to attach your preliminary proposal.');
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "OtwLead" WHERE id = ${sourceLeadId} FOR UPDATE`;
    const lead = await tx.otwLead.findUnique({ where: { id: sourceLeadId }, select: { qualificationSource: true, interestType: true, metadata: true } });
    const metadata = lead?.metadata && typeof lead.metadata === 'object' && !Array.isArray(lead.metadata) ? lead.metadata : {};
    if (!lead || lead.qualificationSource !== 'AUTHENTICATED_BOOKING_V1' || lead.interestType !== 'BUSINESS_ACCOUNT' ||
        metadata.userId !== input.userId || !readPreliminaryProposal(metadata)) {
      throw new ProposalReviewError(404, 'The preliminary proposal is unavailable for this account.');
    }
    const existing = await tx.businessMembershipInvoiceRequest.findUnique({ where: { sourceLeadId } });
    if (existing) {
      if (!sameIntake(existing, input)) throw new ProposalReviewError(409, 'This proposal already has a different review request. Contact OTW to amend it.');
      return existing;
    }
    return mode === 'create' ? tx.businessMembershipInvoiceRequest.create({ data: input }) : null;
  });
}
