import 'server-only';
import type { MayneCreditLot, Prisma, PrismaClient } from '@prisma/client';
import { recordAudit } from './audit';
import { MAYNE_MILE_CENTS, otwFeatures, type OtwConfig } from './otw-config';
import type { CreditShare } from './service-economics';

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;
const DAY = 86_400_000;
const NOTICE_DAYS = 14;
const RESTORED_DAYS = 30;
export class CreditError extends Error {}

/** One Mayne Mile is $3.00. A $24 balance reads as 8 and a $1 balance as 0.33. */
export const asMayneMiles = (cents: number) => Math.round(cents / MAYNE_MILE_CENTS * 100) / 100;

function positive(cents: number) {
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 10_000_000) throw new CreditError('Enter a valid amount.');
}

/** Serializes every balance change for one customer until the transaction ends. */
export async function lockCredits(tx: Tx, userId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'mayne-credits:' + userId}, 0))`;
}

/** Oldest issuance first. Within one issuance the dated promotional part goes before the purchased part. */
export async function spendableLots(db: Db, userId: string, now = new Date()) {
  const lots = await db.mayneCreditLot.findMany({
    where: {
      userId, remainingCents: { gt: 0 },
      ...(otwFeatures().creditExpiration ? { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } : {}),
    },
  });
  return lots.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() ||
    (a.expiresAt?.getTime() ?? Infinity) - (b.expiresAt?.getTime() ?? Infinity) || (a.sourceKey < b.sourceKey ? -1 : 1));
}

const share = (lot: MayneCreditLot, cents: number): CreditShare =>
  ({ cents, collectedCents: lot.issuanceCollectedCents, valueCents: lot.issuanceValueCents });

export async function creditShares(db: Db, userId: string, limitCents = Infinity) {
  const shares: CreditShare[] = [];
  for (const lot of await spendableLots(db, userId)) {
    const cents = Math.min(lot.remainingCents, limitCents);
    if (cents <= 0) break;
    shares.push(share(lot, cents));
    limitCents -= cents;
  }
  return shares;
}

export async function creditSummary(db: Db, userId: string, now = new Date()) {
  const lots = await spendableLots(db, userId, now);
  const total = (kind?: string) => lots.reduce((sum, lot) => sum + (!kind || lot.kind === kind ? lot.remainingCents : 0), 0);
  return { totalCents: total(), purchasedCents: total('PAID'), promotionalCents: total('PROMO'), lots };
}

/** Issues one paid invoice exactly once. The amount above what was paid is promotional and dated. */
export async function issueMembershipCredits(tx: Tx, input: {
  userId: string; invoiceId: string; valueCents: number; collectedCents: number; config: OtwConfig; now?: Date;
}) {
  const now = input.now ?? new Date();
  const key = 'issue:' + input.invoiceId;
  positive(input.valueCents);
  if (!Number.isSafeInteger(input.collectedCents) || input.collectedCents < 0) throw new CreditError('Invalid payment amount.');
  await lockCredits(tx, input.userId);
  const previous = await tx.mayneCreditOperation.findUnique({ where: { key } });
  if (previous) {
    if (previous.userId !== input.userId) throw new CreditError('This payment belongs to another account.');
    return { issuedCents: 0, replayed: true };
  }
  const { processingRate, processingFixedCents } = input.config.costs;
  const kept = input.collectedCents
    ? Math.max(0, input.collectedCents - Math.ceil(input.collectedCents * processingRate) - processingFixedCents) : 0;
  const paid = Math.min(input.valueCents, input.collectedCents);
  const parts = [
    { kind: 'PROMO', cents: input.valueCents - paid, expiresAt: new Date(now.getTime() + input.config.creditDays * DAY) },
    { kind: 'PAID', cents: paid, expiresAt: null },
  ].filter(part => part.cents > 0);
  await tx.mayneCreditOperation.create({
    data: { key, userId: input.userId, type: 'ISSUE', requestedCents: input.valueCents, appliedCents: input.valueCents, collectedCents: kept, reference: input.invoiceId, createdAt: now },
  });
  for (const part of parts) {
    const lot = await tx.mayneCreditLot.create({
      data: {
        userId: input.userId, kind: part.kind, sourceKey: `${key}:${part.kind}`, originalCents: part.cents, remainingCents: part.cents,
        issuanceCollectedCents: kept, issuanceValueCents: input.valueCents, expiresAt: part.expiresAt, createdAt: now,
      },
    });
    await tx.mayneCreditEntry.create({ data: { operationKey: key, lotId: lot.id, amountCents: part.cents, createdAt: now } });
  }
  await settleReversal(tx, input.invoiceId, 'system');
  return { issuedCents: input.valueCents, replayed: false };
}

async function take(tx: Tx, input: {
  userId: string; key: string; type: string; requestedCents: number; reference?: string; reason?: string; actorId?: string; lots: MayneCreditLot[];
}) {
  let left = input.requestedCents;
  const used: Array<{ lot: MayneCreditLot; cents: number }> = [];
  for (const lot of input.lots) {
    const cents = Math.min(left, lot.remainingCents);
    if (cents <= 0) continue;
    used.push({ lot, cents });
    left -= cents;
  }
  const appliedCents = input.requestedCents - left;
  await tx.mayneCreditOperation.create({
    data: { key: input.key, userId: input.userId, type: input.type, requestedCents: input.requestedCents, appliedCents,
      reference: input.reference, reason: input.reason, actorId: input.actorId },
  });
  for (const { lot, cents } of used) {
    const changed = await tx.mayneCreditLot.updateMany({
      where: { id: lot.id, remainingCents: { gte: cents } }, data: { remainingCents: { decrement: cents } },
    });
    if (changed.count !== 1) throw new CreditError('The balance changed. Please try again.');
    await tx.mayneCreditEntry.create({ data: { operationKey: input.key, lotId: lot.id, amountCents: -cents } });
  }
  return { appliedCents, shares: used.map(({ lot, cents }) => share(lot, cents)) };
}

/** Applies as much of the balance as possible. The caller collects the rest another way. */
export async function redeemCredits(tx: Tx, input: { userId: string; key: string; requestedCents: number; reference: string; actorId?: string }) {
  positive(input.requestedCents);
  const key = 'redeem:' + input.key;
  await lockCredits(tx, input.userId);
  const previous = await tx.mayneCreditOperation.findUnique({ where: { key }, include: { entries: { include: { lot: true } } } });
  if (previous) {
    if (previous.userId !== input.userId || previous.requestedCents !== input.requestedCents) throw new CreditError('This request was already used for a different payment.');
    return { appliedCents: previous.appliedCents, remainingDueCents: input.requestedCents - previous.appliedCents,
      shares: previous.entries.map(entry => share(entry.lot, -entry.amountCents)), replayed: true };
  }
  const result = await take(tx, { ...input, key, type: 'REDEEM', lots: await spendableLots(tx, input.userId) });
  return { ...result, remainingDueCents: input.requestedCents - result.appliedCents, replayed: false };
}

/** Returns credit to the exact lots it came from, newest use first. Never returns more than was used. */
export async function restoreCredits(tx: Tx, input: {
  redemptionKey: string; key: string; cents?: number; reason: string; actorId?: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  const redemption = await tx.mayneCreditOperation.findUnique({ where: { key: 'redeem:' + input.redemptionKey } });
  if (!redemption) return { restoredCents: 0 };
  await lockCredits(tx, redemption.userId);
  const key = 'restore:' + input.key;
  const previous = await tx.mayneCreditOperation.findUnique({ where: { key } });
  if (previous) {
    if (previous.reference !== redemption.key) throw new CreditError('This refund was already used for a different payment.');
    return { restoredCents: previous.appliedCents };
  }
  const entries = await tx.mayneCreditEntry.findMany({
    where: { OR: [{ operationKey: redemption.key }, { operation: { type: 'RESTORE', reference: redemption.key } }] }, include: { lot: true },
  });
  const outstanding = new Map<string, { lot: MayneCreditLot; cents: number }>();
  for (const entry of entries) {
    const item = outstanding.get(entry.lotId) ?? { lot: entry.lot, cents: 0 };
    item.cents -= entry.amountCents;
    outstanding.set(entry.lotId, item);
  }
  const available = [...outstanding.values()].reduce((sum, item) => sum + item.cents, 0);
  const requested = input.cents ?? available;
  if (!Number.isSafeInteger(requested) || requested < 0 || requested > available) throw new CreditError('The refund is more than the credit used.');
  if (!requested) return { restoredCents: 0 };
  await tx.mayneCreditOperation.create({
    data: { key, userId: redemption.userId, type: 'RESTORE', requestedCents: requested, appliedCents: requested, reference: redemption.key, reason: input.reason, actorId: input.actorId },
  });
  let left = requested;
  const order = [...outstanding.values()].sort((a, b) => b.lot.createdAt.getTime() - a.lot.createdAt.getTime() || (a.lot.kind === 'PAID' ? -1 : 1));
  for (const { lot, cents } of order) {
    const back = Math.min(left, cents);
    if (back <= 0) continue;
    left -= back;
    // Credit must not come back already expired.
    const soonest = new Date(now.getTime() + RESTORED_DAYS * DAY);
    await tx.mayneCreditLot.update({
      where: { id: lot.id },
      data: { remainingCents: { increment: back }, ...(lot.expiresAt && lot.expiresAt < soonest ? { expiresAt: soonest, expiryNoticeAt: null } : {}) },
    });
    await tx.mayneCreditEntry.create({ data: { operationKey: key, lotId: lot.id, amountCents: back } });
  }
  // Credit from a refunded membership must not come back to life through a service refund.
  const invoices = new Set(order.map(({ lot }) => /^issue:(.+):(?:PAID|PROMO)$/.exec(lot.sourceKey)?.[1]).filter((value): value is string => Boolean(value)));
  for (const invoiceId of [...invoices].sort()) await settleReversal(tx, invoiceId, input.actorId ?? 'system');
  return { restoredCents: requested };
}

/**
 * Brings an issuance in line with the refunds and disputes recorded for its invoice. It removes what is left, records
 * any part already spent as an exception for a person, and gives credit back if a refund fails or a dispute is won.
 */
export async function settleReversal(tx: Tx, invoiceId: string, actorId: string) {
  const issued = await tx.mayneCreditOperation.findUnique({ where: { key: 'issue:' + invoiceId } });
  // A refund can arrive before the payment event. The issuance settles it when it is created.
  if (!issued) return null;
  await lockCredits(tx, issued.userId);
  const reversal = await tx.membershipCreditReversal.findUnique({ where: { invoiceId } });
  if (!reversal) return null;
  const reversed = Math.min(reversal.paidCents, reversal.refundedCents + reversal.disputedCents);
  const wanted = Math.round(issued.appliedCents * reversed / reversal.paidCents);
  const lots = (await tx.mayneCreditLot.findMany({ where: { sourceKey: { startsWith: `issue:${invoiceId}:` } } })).sort((a, b) => a.kind === b.kind ? 0 : a.kind === 'PAID' ? -1 : 1);
  const steps = await tx.mayneCreditOperation.findMany({ where: { reference: invoiceId, type: { in: ['REVERSE', 'REINSTATE'] } }, include: { entries: true } });
  const taken = new Map<string, number>();
  for (const entry of steps.flatMap(step => step.entries)) taken.set(entry.lotId, (taken.get(entry.lotId) ?? 0) - entry.amountCents);
  let removed = [...taken.values()].reduce((sum, cents) => sum + cents, 0);
  const key = `reversal:${invoiceId}:${steps.length + 1}`;
  const reason = reversal.disputedCents ? 'Membership payment disputed' : 'Membership payment refunded';
  const available = lots.reduce((sum, lot) => sum + lot.remainingCents, 0);

  if (wanted > removed && available > 0) {
    removed += (await take(tx, { userId: issued.userId, key, type: 'REVERSE', requestedCents: Math.min(wanted - removed, available), reference: invoiceId, reason, actorId, lots })).appliedCents;
  } else if (wanted < removed) {
    let back = removed - wanted;
    await tx.mayneCreditOperation.create({ data: { key, userId: issued.userId, type: 'REINSTATE', requestedCents: back, appliedCents: back, reference: invoiceId, reason: 'Refund failed or dispute resolved', actorId } });
    for (const lot of lots) {
      const cents = Math.min(back, taken.get(lot.id) ?? 0);
      if (cents <= 0) continue;
      back -= cents;
      await tx.mayneCreditLot.update({ where: { id: lot.id }, data: { remainingCents: { increment: cents } } });
      await tx.mayneCreditEntry.create({ data: { operationKey: key, lotId: lot.id, amountCents: cents } });
    }
    removed = wanted;
  }
  const shortfallCents = wanted - removed;
  // Later profit checks must see the cash OTW still holds for the credit that is left.
  await tx.mayneCreditLot.updateMany({
    where: { sourceKey: { startsWith: `issue:${invoiceId}:` } },
    data: { issuanceCollectedCents: Math.max(0, (issued.collectedCents ?? 0) - reversed), issuanceValueCents: Math.max(1, issued.appliedCents - wanted) },
  });
  if (removed !== reversal.removedCents || shortfallCents !== reversal.shortfallCents) {
    await tx.membershipCreditReversal.update({ where: { invoiceId }, data: { userId: issued.userId, removedCents: removed, shortfallCents } });
    await recordAudit(tx, { actorId, action: shortfallCents ? 'CREDIT_REVERSAL_SHORTFALL' : 'CREDIT_REVERSAL_SETTLED', subjectType: 'USER', subjectId: issued.userId, reason,
      before: { removedCents: reversal.removedCents, shortfallCents: reversal.shortfallCents }, after: { invoiceId, removedCents: removed, shortfallCents } });
  }
  return { removedCents: removed, shortfallCents };
}

/** Manual full reversal, for a refund made outside Stripe. */
export async function revokeIssuance(tx: Tx, input: { invoiceId: string; actorId: string; reason: string }) {
  const issued = await tx.mayneCreditOperation.findUnique({ where: { key: 'issue:' + input.invoiceId } });
  if (!issued) throw new CreditError('No credit was issued for that invoice.');
  await lockCredits(tx, issued.userId);
  const paidCents = Math.max(1, issued.requestedCents);
  await tx.membershipCreditReversal.upsert({
    where: { invoiceId: input.invoiceId }, create: { invoiceId: input.invoiceId, userId: issued.userId, paidCents, refundedCents: paidCents, source: 'MANUAL' },
    update: { paidCents, refundedCents: paidCents, disputedCents: 0, source: 'MANUAL' },
  });
  await recordAudit(tx, { actorId: input.actorId, action: 'CREDIT_ISSUANCE_REVOKED', subjectType: 'USER', subjectId: issued.userId, reason: input.reason, after: { invoiceId: input.invoiceId } });
  const result = (await settleReversal(tx, input.invoiceId, input.actorId))!;
  return { removedCents: result.removedCents, alreadySpentCents: result.shortfallCents };
}

/** Admin change. Added credit is promotional; removals never push a balance below zero. */
export async function adjustCredits(tx: Tx, input: { userId: string; key: string; cents: number; reason: string; actorId: string; config: OtwConfig }) {
  positive(Math.abs(input.cents));
  if (input.reason.trim().length < 5) throw new CreditError('Give a reason for this change.');
  await lockCredits(tx, input.userId);
  const key = 'adjust:' + input.key;
  const previous = await tx.mayneCreditOperation.findUnique({ where: { key } });
  if (previous) {
    if (previous.userId !== input.userId || previous.requestedCents !== Math.abs(input.cents)) throw new CreditError('Refresh the page and try again.');
    return;
  }
  const before = (await creditSummary(tx, input.userId)).totalCents;
  if (input.cents > 0) {
    const lot = await tx.mayneCreditLot.create({
      data: { userId: input.userId, kind: 'PROMO', sourceKey: key, originalCents: input.cents, remainingCents: input.cents,
        issuanceCollectedCents: 0, issuanceValueCents: input.cents, expiresAt: new Date(Date.now() + input.config.creditDays * DAY) },
    });
    await tx.mayneCreditOperation.create({ data: { key, userId: input.userId, type: 'ADJUST', requestedCents: input.cents, appliedCents: input.cents, reason: input.reason, actorId: input.actorId } });
    await tx.mayneCreditEntry.create({ data: { operationKey: key, lotId: lot.id, amountCents: input.cents } });
  } else {
    if (-input.cents > before) throw new CreditError('The customer does not have that much credit.');
    await take(tx, { userId: input.userId, key, type: 'ADJUST', requestedCents: -input.cents, reason: input.reason, actorId: input.actorId, lots: await spendableLots(tx, input.userId) });
  }
  await recordAudit(tx, { actorId: input.actorId, action: 'CREDIT_ADJUSTED', subjectType: 'USER', subjectId: input.userId, reason: input.reason,
    before: { cents: before }, after: { cents: before + input.cents } });
}

/** Removes only promotional credit past its date, and only for customers who were warned. Off by default. */
export async function expireCredits(db: PrismaClient, now = new Date()) {
  if (!otwFeatures().creditExpiration) return 0;
  const due = await db.mayneCreditLot.findMany({
    where: { kind: 'PROMO', remainingCents: { gt: 0 }, expiresAt: { lte: now }, expiryNoticeAt: { not: null } }, select: { id: true, userId: true }, take: 200,
  });
  for (const { id, userId } of due) {
    await db.$transaction(async tx => {
      await lockCredits(tx, userId);
      const lot = await tx.mayneCreditLot.findUnique({ where: { id } });
      if (!lot?.expiresAt || !lot.remainingCents || lot.expiresAt > now) return;
      await take(tx, { userId, key: `expire:${id}:${lot.expiresAt.getTime()}`, type: 'EXPIRE', requestedCents: lot.remainingCents, lots: [lot] });
    });
  }
  return due.length;
}

export async function sendExpiryNotices(db: PrismaClient, send: (email: string, cents: number, expiresAt: Date, key: string) => Promise<void>, now = new Date()) {
  if (!otwFeatures().creditExpiration) return 0;
  const lots = await db.mayneCreditLot.findMany({
    where: { kind: 'PROMO', remainingCents: { gt: 0 }, expiryNoticeAt: null, expiresAt: { lte: new Date(now.getTime() + NOTICE_DAYS * DAY) } },
    include: { user: { select: { email: true } } }, orderBy: { expiresAt: 'asc' }, take: 50,
  });
  let sent = 0;
  for (const lot of lots) {
    // A late first notice still gives the customer the full warning period.
    const soonest = new Date(now.getTime() + (NOTICE_DAYS - 1) * DAY);
    const expiresAt = lot.expiresAt! < soonest ? soonest : lot.expiresAt!;
    try {
      await send(lot.user.email, lot.remainingCents, expiresAt, `credit-expiry-${lot.id}-${lot.expiresAt!.getTime()}`);
      await db.mayneCreditLot.update({ where: { id: lot.id }, data: { expiryNoticeAt: now, expiresAt } });
      sent++;
    } catch {
      console.error('[mayne-credits] expiry notice failed', lot.id);
    }
  }
  return sent;
}
