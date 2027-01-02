import 'server-only';
import { Prisma, type ExtendAdvance, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { recordAudit } from './audit';
import { missingRepresentativeChecks } from './driver-compliance';
import { otwFeatures, type OtwConfig } from './otw-config';

type Tx = Prisma.TransactionClient;
export class ExtendError extends Error {}

const DAY = 86_400_000;
/** Statuses in which company money is or may be committed. */
export const COMMITTED = ['APPROVED', 'PURCHASED', 'PAYMENT_FAILED', 'COLLECTED', 'DISCREPANCY'];
export const EXTEND_CATEGORIES = { GROCERY: 'Groceries', HOUSEHOLD: 'Household items', RETAIL: 'Store purchase', FOOD: 'Prepared food', SUPPLIES: 'Business supplies' } as const;
// Cash withdrawals, transfers, gift cards, cash equivalents and restricted goods are never advanced.
const PROHIBITED = /\b(gift\s*-?cards?|prepaid|visa card|cash\s*-?(back|advance|out|withdrawal)|withdraw(al)?|atm|wire|western union|moneygram|money\s*-?orders?|cash\s*app|zelle|venmo|paypal|transfer|bitcoin|crypto\w*|lottery|lotto|scratch\s*-?offs?|casino|chips|alcohol|beer|wine|liquor|vodka|whiskey|tobacco|cigar(ette)?s?|vapes?|nicotine|cannabis|marijuana|thc|cbd|guns?|firearms?|ammo|ammunition|fireworks|prescriptions?|medications?)\b/i;
// Snack foods only; casino chips are caught by the word "casino".
const SAFE_CHIPS = /\b(potato|tortilla|corn|chocolate|snack|pita|banana)\s+chips\b/gi;
export const isProhibitedPurchase = (text: string) => PROHIBITED.test(text.normalize('NFKC').replace(SAFE_CHIPS, ''));

export const extendItems = z.array(z.object({
  name: z.string().trim().min(2).max(160), quantity: z.number().int().min(1).max(100), maxCents: z.number().int().positive().max(25_000),
  substitute: z.string().trim().max(160).optional(),
}).strict()).min(1).max(40);

const receipt = z.object({
  merchant: z.string().trim().min(2).max(160), receiptReference: z.string().trim().min(3).max(500), totalCents: z.number().int().positive(),
  substitutionsApproved: z.boolean(), notes: z.string().trim().max(1000).optional(),
}).strict();

const requireOn = () => { if (!otwFeatures().extend) throw new ExtendError('OTW Extend is not available.'); };
const planLimit = (config: OtwConfig, name?: string | null) =>
  name === 'OTW BLACK' ? config.extend.limitCents : 0;

/** Days covered by paid periods. Overlaps and gaps are not counted. */
export function activeDays(starts: Date[], now: Date) {
  let total = 0, covered = 0;
  for (const start of starts.map(date => date.getTime()).sort((a, b) => a - b)) {
    const end = Math.min(now.getTime(), start + 31 * DAY);
    total += Math.max(0, end - Math.max(start, covered));
    covered = Math.max(covered, end);
  }
  return Math.floor(total / DAY);
}

export async function extendEligibility(db: Tx | PrismaClient, userId: string, config: OtwConfig, now = new Date()) {
  const [membership, account, quotes, open, issued, legacy, reversed] = await Promise.all([
    db.membershipSubscription.findUnique({ where: { userId }, include: { plan: { select: { name: true } } } }),
    db.extendAccount.findUnique({ where: { userId } }),
    db.serviceQuote.findMany({ where: { userId, status: 'COMPLETED', paidAt: { not: null } }, select: { paidAt: true, completedAt: true } }),
    db.extendAdvance.findFirst({ where: { openForUserId: userId }, select: { id: true } }),
    db.mayneCreditOperation.findMany({ where: { userId, type: 'ISSUE' }, select: { createdAt: true, reference: true } }),
    db.serviceMilesLedger.findMany({ where: { wallet: { userId }, transactionType: 'ROLL_IN' }, select: { createdAt: true } }),
    db.membershipCreditReversal.findMany({ where: { userId, OR: [{ refundedCents: { gt: 0 } }, { disputedCents: { gt: 0 } }] }, select: { invoiceId: true } }),
  ]);
  const active = membership?.status === 'ACTIVE' && (!membership.currentPeriodEnd || membership.currentPeriodEnd > now);
  const bad = new Set(reversed.map(row => row.invoiceId));
  const days = activeDays([...issued.filter(row => !bad.has(row.reference ?? '')), ...legacy].map(row => row.createdAt), now);
  // Prepaid means the payment arrived before the service was finished.
  const prepaid = quotes.filter(row => row.completedAt && row.paidAt! <= row.completedAt).length;
  const maximum = planLimit(config, membership?.plan?.name);
  const missing = [
    [active && maximum > 0, 'Active OTW BLACK membership'],
    [active && days >= config.extend.minimumDays, `${config.extend.minimumDays} days of active, paid membership`],
    [prepaid >= config.extend.minimumServices, `${config.extend.minimumServices} completed services paid in advance`],
    [!reversed.length, 'No refunded or disputed membership payment'],
    [account?.identityVerifiedAt, 'Identity verified'], [account?.addressVerifiedAt, 'Address verified'],
    [account?.backupPaymentVerifiedAt, 'Backup payment verified'], [account?.standingApprovedAt, 'Account in good standing'],
    [account?.status === 'APPROVED', 'Approved by OTW'], [!open, 'No open advance'],
  ].filter(([met]) => !met).map(([, label]) => label as string);
  return { eligible: missing.length === 0, missing, limitCents: Math.min(maximum, account?.approvedLimitCents ?? 0) };
}

const due = (a: Pick<ExtendAdvance, 'merchandiseCents' | 'refundedCents' | 'serviceCents' | 'creditsCents'>) =>
  a.merchandiseCents - a.refundedCents + a.serviceCents - a.creditsCents;
export const extendDueCents = due;

/** Company money still out: the ceiling until bought, then merchandise not yet handed back to OTW. */
export const exposureCents = (advances: ExtendAdvance[]) => advances.reduce((sum, a) => sum +
  (a.status === 'APPROVED' ? a.ceilingCents : Math.min(a.merchandiseCents - a.refundedCents, Math.max(0, due(a) - a.reconciledCents))), 0);

async function locked<T>(db: PrismaClient, work: (tx: Tx) => Promise<T>) {
  try {
    return await db.$transaction(async tx => {
      // One organization-wide lock keeps the company limit exact when approvals arrive together.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('otw-extend', 0))`;
      return work(tx);
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ExtendError('There is already an open advance or this payment was already recorded.');
    throw error;
  }
}

async function load(tx: Tx, id: string, statuses: string[]) {
  const advance = await tx.extendAdvance.findUnique({ where: { id } });
  if (!advance || !statuses.includes(advance.status)) throw new ExtendError('This step is not available for the advance.');
  return advance;
}

async function change(tx: Tx, before: ExtendAdvance, actorId: string, action: string, data: Prisma.ExtendAdvanceUncheckedUpdateInput, reason?: string) {
  const after = await tx.extendAdvance.update({ where: { id: before.id }, data });
  const money = (a: ExtendAdvance) => ({ status: a.status, ceilingCents: a.ceilingCents, merchandiseCents: a.merchandiseCents, refundedCents: a.refundedCents,
    serviceCents: a.serviceCents, creditsCents: a.creditsCents, collectedCents: a.collectedCents, reconciledCents: a.reconciledCents });
  await recordAudit(tx, { actorId, action, subjectType: 'EXTEND_ADVANCE', subjectId: before.id, reason, before: money(before), after: money(after) });
  return after;
}

/** Called for the signed-in customer. Their request records approval of the items, substitutes and ceiling. */
export function requestAdvance(db: PrismaClient, config: OtwConfig, input: {
  userId: string; quoteId?: string; category: string; items: unknown; ceilingCents: number; approved: boolean;
}) {
  requireOn();
  const items = extendItems.safeParse(input.items);
  if (!items.success || !Object.hasOwn(EXTEND_CATEGORIES, input.category)) throw new ExtendError('Check the item list.');
  if (!input.approved) throw new ExtendError('Approve the items and maximum total first.');
  if (items.data.some(item => isProhibitedPurchase(`${item.name} ${item.substitute ?? ''}`))) throw new ExtendError('One of these items cannot be purchased with OTW Extend.');
  const listed = items.data.reduce((sum, item) => sum + item.maxCents * item.quantity, 0);
  if (!Number.isSafeInteger(input.ceilingCents) || input.ceilingCents < listed) throw new ExtendError('The maximum must cover every listed item.');
  return locked(db, async tx => {
    const eligibility = await extendEligibility(tx, input.userId, config);
    if (!eligibility.eligible) throw new ExtendError(eligibility.missing[0]);
    if (input.ceilingCents > eligibility.limitCents) throw new ExtendError('The total is above your approved limit.');
    const quote = input.quoteId ? await tx.serviceQuote.findFirst({ where: { id: input.quoteId, userId: input.userId, status: { in: ['ACCEPTED', 'COMPLETED'] } } }) : null;
    // A service paid in full with credit may still carry a merchandise balance.
    if (input.quoteId && (!quote || (quote.paidAt && quote.dueCents))) throw new ExtendError('Accept the service quote first.');
    const advance = await tx.extendAdvance.create({
      data: {
        userId: input.userId, openForUserId: input.userId, quoteId: quote?.id, category: input.category, items: items.data, ceilingCents: input.ceilingCents,
        serviceCents: quote?.priceCents ?? 0, creditsCents: quote?.creditsCents ?? 0, customerApprovedAt: new Date(),
      },
    });
    await recordAudit(tx, { actorId: input.userId, action: 'EXTEND_REQUESTED', subjectType: 'EXTEND_ADVANCE', subjectId: advance.id, after: { ceilingCents: input.ceilingCents } });
    return advance;
  });
}

export function approveAdvance(db: PrismaClient, config: OtwConfig, id: string, actorId: string, representativeId: string) {
  requireOn();
  return locked(db, async tx => {
    const advance = await load(tx, id, ['REQUESTED']);
    if (advance.userId === actorId) throw new ExtendError('Someone else must approve this advance.');
    if ((await missingRepresentativeChecks(tx, representativeId)).length) throw new ExtendError('This representative has not passed every check.');
    const { missing, limitCents } = await extendEligibility(tx, advance.userId, config);
    const blocking = missing.filter(item => item !== 'No open advance');
    if (blocking.length || advance.ceilingCents > limitCents) throw new ExtendError(blocking[0] ?? 'The total is above the approved limit.');
    const exposure = exposureCents(await tx.extendAdvance.findMany({ where: { status: { in: COMMITTED } } }));
    if (exposure + advance.ceilingCents > config.extend.organizationLimitCents) throw new ExtendError('This would pass the company purchasing limit.');
    return change(tx, advance, actorId, 'EXTEND_APPROVED', { status: 'APPROVED', approvedById: actorId, representativeId });
  });
}

/** Recorded from the receipt, after paying with company funds. Representatives never pay personally. */
export function recordPurchase(db: PrismaClient, id: string, actorId: string, details: unknown) {
  requireOn();
  const parsed = receipt.safeParse(details);
  if (!parsed.success) throw new ExtendError('Enter the store, receipt and total.');
  if (!parsed.data.substitutionsApproved) throw new ExtendError('Confirm that every substitute was approved.');
  return locked(db, async tx => {
    const advance = await load(tx, id, ['APPROVED']);
    if (parsed.data.totalCents > advance.ceilingCents) throw new ExtendError('The receipt is above the approved maximum.');
    return change(tx, advance, actorId, 'EXTEND_PURCHASED', { status: 'PURCHASED', purchase: parsed.data, merchandiseCents: parsed.data.totalCents, purchasedAt: new Date() });
  });
}

/** Full payment is confirmed before handover. A repeated key returns the first result. */
export function recordCollection(db: PrismaClient, id: string, actorId: string, input: { key: string; cents: number }) {
  requireOn();
  return locked(db, async tx => {
    const advance = await tx.extendAdvance.findUnique({ where: { id } });
    if (advance?.collectionKey && advance.collectionKey === input.key && advance.collectedCents === input.cents) return advance;
    if (!advance || !['PURCHASED', 'PAYMENT_FAILED'].includes(advance.status)) throw new ExtendError('Payment was already recorded or is not due.');
    if (input.cents !== due(advance)) throw new ExtendError('Collect the exact amount due before releasing the order.');
    // One payment settles the merchandise and the service together.
    if (advance.quoteId && advance.serviceCents > advance.creditsCents) {
      const settled = await tx.serviceQuote.updateMany({ where: { id: advance.quoteId, paidAt: null }, data: { paidAt: new Date() } });
      if (settled.count !== 1) throw new ExtendError('The service was already paid.');
    }
    return change(tx, advance, actorId, 'EXTEND_COLLECTED', { status: 'COLLECTED', collectedCents: input.cents, collectionKey: input.key, collectedAt: new Date() });
  });
}

export function recordFailedPayment(db: PrismaClient, id: string, actorId: string, reason: string) {
  requireOn();
  if (reason.trim().length < 5) throw new ExtendError('Give a reason.');
  return locked(db, async tx => {
    const advance = await load(tx, id, ['PURCHASED']);
    await tx.extendAccount.update({ where: { userId: advance.userId }, data: { status: 'SUSPENDED', reason: 'Failed payment: ' + reason } });
    return change(tx, advance, actorId, 'EXTEND_PAYMENT_FAILED', { status: 'PAYMENT_FAILED' }, reason);
  });
}

/** Goods returned to the store. A full return closes the advance without any charge for merchandise. */
export function recordReturn(db: PrismaClient, id: string, actorId: string, cents: number, reason: string) {
  requireOn();
  if (reason.trim().length < 5) throw new ExtendError('Give a reason.');
  return locked(db, async tx => {
    const advance = await load(tx, id, ['PURCHASED', 'PAYMENT_FAILED']);
    if (!Number.isSafeInteger(cents) || cents <= 0 || cents > advance.merchandiseCents - advance.refundedCents) throw new ExtendError('The refund is more than the purchase.');
    const closed = advance.refundedCents + cents === advance.merchandiseCents;
    return change(tx, advance, actorId, 'EXTEND_RETURNED', {
      refundedCents: { increment: cents }, ...(closed ? { status: 'RETURNED', openForUserId: null } : {}),
    }, reason);
  });
}

/** The representative's cash is counted by someone else. A difference stays open and on the record. */
export function reconcile(db: PrismaClient, id: string, actorId: string, countedCents: number, reason?: string) {
  requireOn();
  return locked(db, async tx => {
    const advance = await load(tx, id, ['COLLECTED', 'DISCREPANCY']);
    const representative = advance.representativeId ? await tx.driverProfile.findUnique({ where: { id: advance.representativeId }, select: { userId: true } }) : null;
    if (representative?.userId === actorId) throw new ExtendError('Someone else must count this payment.');
    if (!Number.isSafeInteger(countedCents) || countedCents < 0) throw new ExtendError('Enter the amount counted.');
    const matches = countedCents === advance.collectedCents;
    if (!matches && (reason?.trim().length ?? 0) < 5) throw new ExtendError('Explain the difference.');
    return change(tx, advance, actorId, matches ? 'EXTEND_RECONCILED' : 'EXTEND_DISCREPANCY', {
      status: matches ? 'RECONCILED' : 'DISCREPANCY', reconciledCents: Math.min(countedCents, advance.collectedCents),
      ...(matches ? { reconciledAt: new Date(), openForUserId: null } : {}),
    }, reason);
  });
}

export function cancelAdvance(db: PrismaClient, id: string, actorId: string, reason: string) {
  return locked(db, async tx => {
    const advance = await load(tx, id, ['REQUESTED', 'APPROVED']);
    return change(tx, advance, actorId, 'EXTEND_CANCELED', { status: 'CANCELED', openForUserId: null }, reason);
  });
}

/** Checks can be recorded while the feature is off. Approval also needs every check and a limit. */
export function reviewExtendAccount(db: PrismaClient, config: OtwConfig, input: {
  userId: string; actorId: string; status: 'PENDING' | 'APPROVED' | 'SUSPENDED'; limitCents: number; reason: string;
  identity: boolean; address: boolean; backupPayment: boolean; standing: boolean;
}) {
  if (input.userId === input.actorId) throw new ExtendError('Someone else must review this account.');
  if (input.reason.trim().length < 5) throw new ExtendError('Give a reason.');
  if (!Number.isSafeInteger(input.limitCents) || input.limitCents < 0 || input.limitCents > config.extend.limitCents) throw new ExtendError('Check the limit.');
  const checks = [input.identity, input.address, input.backupPayment, input.standing];
  if (input.status === 'APPROVED' && (!checks.every(Boolean) || !input.limitCents)) throw new ExtendError('Every check and a limit are needed before approval.');
  return locked(db, async tx => {
    const now = new Date(), before = await tx.extendAccount.findUnique({ where: { userId: input.userId } });
    const data = {
      status: input.status, approvedLimitCents: input.limitCents, reason: input.reason, approvedById: input.status === 'APPROVED' ? input.actorId : null,
      identityVerifiedAt: input.identity ? before?.identityVerifiedAt ?? now : null, addressVerifiedAt: input.address ? before?.addressVerifiedAt ?? now : null,
      backupPaymentVerifiedAt: input.backupPayment ? before?.backupPaymentVerifiedAt ?? now : null, standingApprovedAt: input.standing ? before?.standingApprovedAt ?? now : null,
    };
    await tx.extendAccount.upsert({ where: { userId: input.userId }, create: { userId: input.userId, ...data }, update: data });
    await recordAudit(tx, { actorId: input.actorId, action: 'EXTEND_ACCOUNT_REVIEWED', subjectType: 'USER', subjectId: input.userId, reason: input.reason,
      before: { status: before?.status ?? 'NONE', limitCents: before?.approvedLimitCents ?? 0 }, after: { status: input.status, limitCents: input.limitCents } });
  });
}
