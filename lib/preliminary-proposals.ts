import 'server-only';
import { z } from 'zod';
import { getPrisma } from '@/lib/db';
import { buildRecurringProposal } from '@/lib/otw-sales-messages';

const proposalSchema = z.object({
  version: z.literal(1),
  preparedAt: z.string().datetime(),
  subject: z.string().min(1),
  text: z.string().min(1),
  forecastCents: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  requiresQuoteReview: z.boolean(),
  request: z.object({
    pickup: z.string().min(1).max(500), dropoff: z.string().min(1).max(500),
    frequency: z.enum(['WEEKLY', 'MULTIPLE_WEEKLY', 'DAILY', 'MONTHLY']),
    scheduledFor: z.string().datetime().nullable(),
  }),
});

export function preparePreliminaryProposal(input: {
  customerType: string; name: string; forecastCents: number;
  requiresQuoteReview: boolean; recommendation: string;
  request: { pickup: string; dropoff: string; frequency: string; scheduledFor: string | null };
}, now = new Date()) {
  if (input.customerType !== 'BUSINESS' || input.forecastCents <= 0) return null;
  return proposalSchema.parse({
    version: 1, preparedAt: now.toISOString(),
    ...buildRecurringProposal(input), forecastCents: input.forecastCents,
    requiresQuoteReview: input.requiresQuoteReview,
    request: input.request,
  });
}

export function readPreliminaryProposal(metadata: unknown) {
  const parsed = z.object({ preliminaryProposal: proposalSchema }).safeParse(metadata);
  return parsed.success ? parsed.data.preliminaryProposal : null;
}

export async function getPreliminaryProposals(userId: string) {
  const leads = await getPrisma().otwLead.findMany({
    where: {
      qualificationSource: 'AUTHENTICATED_BOOKING_V1',
      interestType: 'BUSINESS_ACCOUNT',
      metadata: { path: ['userId'], equals: userId },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50,
    select: { id: true, metadata: true, invoiceReview: { select: { id: true, planName: true, status: true } } },
  });
  return leads.flatMap(lead => {
    const proposal = readPreliminaryProposal(lead.metadata);
    return proposal ? [{ id: lead.id, ...proposal, invoiceReview: lead.invoiceReview }] : [];
  });
}
