import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import type { Prisma, PrismaClient, ServiceQuote } from '@prisma/client';
import { z } from 'zod';
import { recordAudit } from './audit';
import { creditShares, lockCredits, redeemCredits, restoreCredits } from './mayne-credits';
import { costsConfigured, otwFeatures, type ActiveConfig, type OtwConfig } from './otw-config';
import { evaluatePrice, reviewQuote, type RouteEstimate } from './service-economics';
import { quoteService, URGENCY, type ServiceQuoteInput } from './service-quote';

type Db = PrismaClient | Prisma.TransactionClient;
export class QuoteError extends Error {}
const HOUR = 3_600_000;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export const quoteInputSchema = z.object({
  serviceType: z.enum(['FOOD', 'STORE', 'FRAGILE', 'CONCIERGE', 'RIDE']),
  serviceMiles: z.number().finite().min(0).max(500),
  serviceAt: z.coerce.date(),
  urgency: z.enum(URGENCY).default('SCHEDULED'),
  extraStops: z.number().int().min(0).max(20).default(0),
  shoppingMinutes: z.number().int().min(0).max(480).default(0),
  waitingMinutes: z.number().int().min(0).max(480).default(0),
  returnOrExchange: z.boolean().default(false),
  specialHandling: z.boolean().default(false),
  dedicatedHours: z.number().min(1).max(12).optional(),
}).strict();

const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** The booking owner is taken only from server-written lead data. */
export const leadOwner = (metadata: unknown) => {
  const m = record(metadata);
  return typeof m.bookingFingerprint === 'string' && typeof m.userId === 'string' ? m.userId : null;
};

/** The floor holds for the worse of card payment and the customer's available credit. */
export async function reviewForCustomer(db: Db, config: OtwConfig, input: ServiceQuoteInput, userId: string | null, options: {
  route?: RouteEstimate; otherCents?: number;
} = {}) {
  const published = quoteService(config, input);
  const card = reviewQuote(config, input, published.totalCents, options);
  const credits = userId && otwFeatures().mayneCredits 
    // Goodwill credit has no membership payment behind it. It is a marketing cost, not a reason to raise a price.
    ? (await creditShares(db, userId)).filter(s => s.collectedCents > 0) : [];
  const mixed = credits.length ? reviewQuote(config, input, published.totalCents, { ...options, tender: { method: 'CARD', credits } }) : null;
  return { published, review: mixed && mixed.floorCents > card.floorCents ? mixed : card };
}

export async function createServiceQuote(db: PrismaClient, active: ActiveConfig, input: {
  leadId: string; actorId: string; service: ServiceQuoteInput; priceCents: number; validHours: number;
  route?: RouteEstimate; otherCents?: number; overrideReason?: string; customerNote?: string; ownerApproved?: boolean;
}) {
  const { config, version } = active;
  if (!costsConfigured(config)) throw new QuoteError('Save your real costs on Prices & Controls first.');
  // Without the whole drive, including the way there and back, a price cannot be binding.
  if (!input.route) throw new QuoteError('Enter total driving miles and minutes, including the way there and back.');
  if (!Number.isSafeInteger(input.priceCents) || input.priceCents <= 0 || input.priceCents > 2_000_000) throw new QuoteError('Enter a valid price.');
  if (!Number.isInteger(input.validHours) || input.validHours < 1 || input.validHours > 720) throw new QuoteError('Choose 1 to 720 hours.');
  if (input.otherCents !== undefined && (!Number.isSafeInteger(input.otherCents) || input.otherCents < 0)) throw new QuoteError('Check the other costs.');
  const token = randomBytes(32).toString('base64url');
  const quote = await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'service-quote:' + input.leadId}, 0))`;
    const lead = await tx.otwLead.findUnique({ where: { id: input.leadId } });
    if (!lead) throw new QuoteError('Request not found.');
    const userId = leadOwner(lead.metadata);
    const { published, review } = await reviewForCustomer(tx, config, input.service, userId, input);
    const minimum = config.services[input.service.serviceType].minimum;
    const floorCents = Math.max(minimum, review.floorCents);
    const overrideReason = input.overrideReason?.trim() || null;
    if (input.priceCents < floorCents) {
      if (!input.ownerApproved) throw new QuoteError('This price is below the floor. Only the owner can approve it.');
      if ((overrideReason?.length ?? 0) < 10) throw new QuoteError('This price is below the floor. Write the reason for approving it.');
    }
    const estimate = record(lead.metadata).websitePriceCents;
    const customerEstimateCents = typeof estimate === 'number' ? estimate : null;
    const customerNote = input.customerNote?.trim() || null;
    if (customerEstimateCents !== null && input.priceCents > customerEstimateCents && (customerNote?.length ?? 0) < 10) {
      throw new QuoteError('This price is above the customer’s estimate. Write a note telling them why.');
    }
    const open = await tx.serviceQuote.findMany({ where: { leadId: lead.id } });
    if (open.some(q => ['ACCEPTED', 'COMPLETED'].includes(q.status))) throw new QuoteError('This request already has an accepted quote.');
    await tx.serviceQuote.updateMany({ where: { leadId: lead.id, status: 'SENT' }, data: { status: 'REPLACED' } });
    const adjustment = input.priceCents - published.totalCents;
    const created = await tx.serviceQuote.create({
      data: {
        leadId: lead.id, revision: open.length + 1, userId, serviceType: input.service.serviceType, configVersion: version,
        customerEstimateCents, priceCents: input.priceCents, floorCents, customerNote, overrideReason,
        input: JSON.parse(JSON.stringify(input.service)),
        lines: [...published.lines, ...(adjustment ? [{ code: 'ADJUSTMENT', label: adjustment > 0 ? 'Trip adjustment' : 'Discount', cents: adjustment }] : [])],
        economics: JSON.parse(JSON.stringify({ ...review, confirmed: evaluatePrice(config, review.cost.directCents, input.priceCents, { method: 'CARD' }), costs: config.costs })),
        tokenHash: hash(token), expiresAt: new Date(Date.now() + input.validHours * HOUR), createdById: input.actorId,
      },
    });
    await recordAudit(tx, { actorId: input.actorId, action: input.priceCents < floorCents ? 'QUOTE_BELOW_FLOOR' : 'QUOTE_CREATED', subjectType: 'SERVICE_QUOTE', subjectId: created.id,
      reason: overrideReason, after: { priceCents: input.priceCents, floorCents, configVersion: version } });
    return created;
  });
  return { quote, token };
}

export const findQuoteByToken = (db: Db, token: string) =>
  /^[\w-]{43}$/.test(token) ? db.serviceQuote.findUnique({ where: { tokenHash: hash(token) } }) : Promise.resolve(null);

/** What a customer may see. Costs, margins and internal reasons are never included. */
export const publicQuote = (quote: ServiceQuote) => ({
  status: quote.status === 'SENT' && quote.expiresAt <= new Date() ? 'EXPIRED' : quote.status, priceCents: quote.priceCents,
  customerEstimateCents: quote.customerEstimateCents, customerNote: quote.customerNote, expiresAt: quote.expiresAt,
  lines: quote.lines as Array<{ label: string; cents: number }>, creditsCents: quote.creditsCents, dueCents: quote.dueCents,
});

/** Nothing is scheduled until the customer accepts. Credit is used only for the signed-in owner of the request. */
export async function decideQuote(db: PrismaClient, token: string, decision: 'ACCEPT' | 'DECLINE', options: { viewerId?: string | null; useCredits?: boolean } = {}) {
  const found = await findQuoteByToken(db, token);
  if (!found) throw new QuoteError('This quote is not available.');
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'service-quote:' + found.leadId}, 0))`;
    const quote = await tx.serviceQuote.findUniqueOrThrow({ where: { id: found.id } });
    const target = decision === 'ACCEPT' ? 'ACCEPTED' : 'DECLINED';
    if (quote.status === target) return quote;
    if (quote.status !== 'SENT') throw new QuoteError('This quote is no longer open.');
    if (quote.expiresAt <= new Date()) throw new QuoteError('This quote has expired. Ask OTW for a new one.');
    let creditsCents = 0;
    if (decision === 'ACCEPT' && options.useCredits) {
      if (!otwFeatures().mayneCredits || !quote.userId || quote.userId !== options.viewerId) throw new QuoteError('Sign in to the account that made this request to use Mayne Miles.');
      creditsCents = (await redeemCredits(tx, { userId: quote.userId, key: 'quote:' + quote.id, requestedCents: quote.priceCents, reference: quote.id, actorId: quote.userId })).appliedCents;
    }
    return tx.serviceQuote.update({
      where: { id: quote.id },
      data: { status: target, decidedAt: new Date(), creditsCents, dueCents: decision === 'ACCEPT' ? quote.priceCents - creditsCents : null,
        ...(decision === 'ACCEPT' && creditsCents === quote.priceCents ? { paidAt: new Date() } : {}) },
    });
  });
}

const actualSchema = z.object({
  drivingMiles: z.number().finite().min(0).max(2000), minutes: z.number().finite().min(0).max(2880),
  otherCents: z.number().int().min(0).max(1_000_000), paymentMethod: z.enum(['CARD', 'CASH']),
}).strict();

async function update(db: PrismaClient, id: string, work: (tx: Prisma.TransactionClient, quote: ServiceQuote) => Promise<ServiceQuote>) {
  const found = await db.serviceQuote.findUnique({ where: { id }, select: { leadId: true } });
  if (!found) throw new QuoteError('Quote not found.');
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'service-quote:' + found.leadId}, 0))`;
    return work(tx, await tx.serviceQuote.findUniqueOrThrow({ where: { id } }));
  });
}

export const cancelQuote = (db: PrismaClient, id: string, actorId: string, reason: string) => update(db, id, async (tx, quote) => {
  if (!['SENT', 'ACCEPTED'].includes(quote.status)) throw new QuoteError('This quote cannot be canceled.');
  if (reason.trim().length < 5) throw new QuoteError('Give a reason.');
  if (await tx.extendAdvance.findFirst({ where: { quoteId: id, openForUserId: { not: null } } })) throw new QuoteError('Close the open advance first.');
  await restoreCredits(tx, { redemptionKey: 'quote:' + id, key: 'cancel:' + id, reason, actorId });
  await recordAudit(tx, { actorId, action: 'QUOTE_CANCELED', subjectType: 'SERVICE_QUOTE', subjectId: id, reason, before: { status: quote.status, creditsCents: quote.creditsCents } });
  return tx.serviceQuote.update({ where: { id }, data: { status: 'CANCELED', creditsCents: 0 } });
});

/** Saves real miles and time next to the estimate. The accepted price never changes here. */
export const completeQuote = (db: PrismaClient, id: string, actorId: string, details: unknown) => update(db, id, async (tx, quote) => {
  if (quote.status !== 'ACCEPTED') throw new QuoteError('Only an accepted quote can be completed.');
  const parsed = actualSchema.safeParse(details);
  if (!parsed.success) throw new QuoteError('Check the trip details.');
  const actual = parsed.data;
  const economics = quote.economics as unknown as { costs: OtwConfig['costs'] };
  const directCents = Math.ceil(actual.drivingMiles * economics.costs.vehicleCentsPerMile) + Math.ceil(actual.minutes * economics.costs.laborCentsPerHour / 60) + actual.otherCents;
  const spent = quote.creditsCents
    ? await tx.mayneCreditEntry.findMany({ where: { operationKey: 'redeem:quote:' + id }, include: { lot: true } }) : [];
  const credits = spent.map(e => ({ cents: -e.amountCents, collectedCents: e.lot.issuanceCollectedCents, valueCents: e.lot.issuanceValueCents }));
  const result = evaluatePrice({ costs: economics.costs } as OtwConfig, directCents, quote.priceCents, { method: actual.paymentMethod, credits });
  await recordAudit(tx, { actorId, action: 'QUOTE_COMPLETED', subjectType: 'SERVICE_QUOTE', subjectId: id, after: { ...actual, contributionCents: result.contributionCents } });
  return tx.serviceQuote.update({ where: { id }, data: { status: 'COMPLETED', completedAt: new Date(), actuals: JSON.parse(JSON.stringify({ ...actual, ...result })) } });
});

/** Records a payment that was already received elsewhere. This never charges anyone. */
export const recordQuotePayment = (db: PrismaClient, id: string, actorId: string, cents: number) => update(db, id, async (tx, quote) => {
  if (!['ACCEPTED', 'COMPLETED'].includes(quote.status) || quote.paidAt) throw new QuoteError('This quote is already paid or not accepted.');
  if (cents !== quote.dueCents) throw new QuoteError('The amount must match what is due.');
  if (await tx.extendAdvance.findFirst({ where: { quoteId: id, openForUserId: { not: null } } })) throw new QuoteError('This is being collected with an open advance.');
  await recordAudit(tx, { actorId, action: 'QUOTE_PAYMENT_RECORDED', subjectType: 'SERVICE_QUOTE', subjectId: id, after: { cents } });
  return tx.serviceQuote.update({ where: { id }, data: { paidAt: new Date() } });
});

/** Returns credit used on a completed service. A card or cash refund is made where that payment was taken. */
export const refundQuoteCredits = (db: PrismaClient, id: string, input: { cents: number; key: string; actorId: string; reason: string }) => update(db, id, async (tx, quote) => {
  if (quote.status !== 'COMPLETED') throw new QuoteError('Only a completed service can be refunded.');
  if (input.reason.trim().length < 5) throw new QuoteError('Give a reason.');
  if (quote.userId) await lockCredits(tx, quote.userId);
  const { restoredCents } = await restoreCredits(tx, { redemptionKey: 'quote:' + id, key: 'refund:' + input.key, cents: input.cents, reason: input.reason, actorId: input.actorId });
  await recordAudit(tx, { actorId: input.actorId, action: 'QUOTE_CREDIT_REFUNDED', subjectType: 'SERVICE_QUOTE', subjectId: id, reason: input.reason, after: { restoredCents } });
  return quote;
});

