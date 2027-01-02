import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from './postgres';
import { activateMembershipAtomically } from '@/lib/membership-activation';
import { adjustCredits, asMayneMiles, creditSummary, expireCredits, issueMembershipCredits, redeemCredits, restoreCredits, revokeIssuance, sendExpiryNotices } from '@/lib/mayne-credits';
import { CREDIT_MODEL } from '@/lib/otw-config';
import { config } from './fixtures/otw-config';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', async () => ({ getPrisma: () => db }));

beforeEach(() => vi.stubEnv('OTW_MAYNE_CREDITS_ACTIVE', 'true'));
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.$disconnect());

const DAY = 86_400_000;
const user = async () => (await db.user.create({ data: { email: randomUUID() + '@example.invalid', neonAuthId: randomUUID() } })).id;
const issue = (userId: string, valueCents = 10500, collectedCents = 9900, now = new Date(), invoiceId = 'in_' + randomUUID()) =>
  db.$transaction(tx => issueMembershipCredits(tx, { userId, invoiceId, valueCents, collectedCents, config, now })).then(result => ({ ...result, invoiceId }));
const redeem = (userId: string, requestedCents: number, key: string = randomUUID()) =>
  db.$transaction(tx => redeemCredits(tx, { userId, key, requestedCents, reference: 'fixture' })).then(result => ({ ...result, key }));
const restore = (redemptionKey: string, cents?: number, key: string = randomUUID()) =>
  db.$transaction(tx => restoreCredits(tx, { redemptionKey, key, cents, reason: 'Fixture refund' }));
const balance = async (userId: string) => (await creditSummary(db, userId)).totalCents;

it('three $35 deliveries use exactly $105, and a fourth is not covered', async () => {
  const id = await user();
  await issue(id);
  for (const left of [7000, 3500, 0]) {
    expect(await redeem(id, 3500)).toMatchObject({ appliedCents: 3500, remainingDueCents: 0 });
    expect(await balance(id)).toBe(left);
  }
  expect(await redeem(id, 3500)).toMatchObject({ appliedCents: 0, remainingDueCents: 3500 });
});

it('uses a $24 balance toward $35 and leaves $11 to pay', async () => {
  const id = await user();
  await issue(id, 2400, 2300);
  expect(await redeem(id, 3500)).toMatchObject({ appliedCents: 2400, remainingDueCents: 1100 });
  expect([asMayneMiles(2400), asMayneMiles(10500), asMayneMiles(100)]).toEqual([8, 35, 0.33]);
});

it('tracks purchased and promotional value apart, oldest issuance first, and rolls over', async () => {
  const id = await user();
  await issue(id, 10500, 9900, new Date(Date.now() - 40 * DAY));
  await issue(id);
  expect(await creditSummary(db, id)).toMatchObject({ totalCents: 21000, purchasedCents: 19800, promotionalCents: 1200 });
  await redeem(id, 1001);
  const lots = (await creditSummary(db, id)).lots;
  expect(lots.map(lot => [lot.kind, lot.remainingCents, Boolean(lot.expiresAt)])).toEqual([['PAID', 9499, false], ['PROMO', 600, true], ['PAID', 9900, false]]);
});

it('issues an invoice once, even when events arrive together, and never to a second account', async () => {
  const id = await user(), invoice = 'in_' + randomUUID();
  const results = await Promise.all(Array.from({ length: 6 }, () => issue(id, 10500, 9900, new Date(), invoice)));
  expect(results.filter(result => !result.replayed)).toHaveLength(1);
  expect(await balance(id)).toBe(10500);
  await expect(issue(await user(), 10500, 9900, new Date(), invoice)).rejects.toThrow('another account');
});

it('cannot overspend under concurrent redemption, and a repeated request is charged once', async () => {
  const id = await user();
  await issue(id);
  const results = await Promise.all(Array.from({ length: 8 }, () => redeem(id, 3333)));
  expect(results.reduce((sum, result) => sum + result.appliedCents, 0)).toBe(10500);
  expect(await balance(id)).toBe(0);
  const other = await user(), key = randomUUID();
  await issue(other);
  await Promise.all(Array.from({ length: 5 }, () => redeem(other, 3500, key)));
  expect(await balance(other)).toBe(7000);
  await expect(redeem(other, 3000, key)).rejects.toThrow('already used');
  await expect(redeem(id, 3500, key)).rejects.toThrow('already used');
});

it('restores the exact lots on full and partial refunds, never more than was used', async () => {
  const id = await user();
  await issue(id, 10500, 9900, new Date(Date.now() - 20 * DAY));
  await issue(id);
  const before = (await creditSummary(db, id)).lots.map(lot => [lot.id, lot.remainingCents]);
  const { key } = await redeem(id, 12000);
  const refund = randomUUID();
  await Promise.all([restore(key, 1000, refund), restore(key, 1000, refund)]);
  expect(await balance(id)).toBe(10000);
  await expect(restore(key, 11001)).rejects.toThrow('more than');
  await restore(key);
  expect((await creditSummary(db, id)).lots.map(lot => [lot.id, lot.remainingCents])).toEqual(before);
  expect(await restore(key)).toEqual({ restoredCents: 0 });
});

it('removes only what is left after a refunded membership payment', async () => {
  const id = await user(), { invoiceId } = await issue(id);
  await redeem(id, 4000);
  const revoke = () => db.$transaction(tx => revokeIssuance(tx, { invoiceId, actorId: 'admin', reason: 'Payment refunded' }));
  expect(await revoke()).toEqual({ removedCents: 6500, alreadySpentCents: 4000 });
  expect(await revoke()).toEqual({ removedCents: 6500, alreadySpentCents: 4000 });
  expect(await balance(id)).toBe(0);
});

it('audits admin adjustments and refuses unsafe ones', async () => {
  const id = await user(), key = randomUUID();
  const adjust = (cents: number, reason = 'Late delivery', k: string = randomUUID()) => db.$transaction(tx => adjustCredits(tx, { userId: id, key: k, cents, reason, actorId: 'admin', config }));
  await adjust(1500, undefined, key); await adjust(1500, undefined, key);
  await adjust(-500);
  expect(await balance(id)).toBe(1000);
  await expect(adjust(-1001)).rejects.toThrow('does not have');
  await expect(adjust(100, '')).rejects.toThrow('reason');
  for (const cents of [0, NaN, 1.5, 1e12]) await expect(adjust(cents)).rejects.toThrow('valid amount');
  expect(await db.otwAuditEvent.findMany({ where: { subjectId: id }, orderBy: { createdAt: 'asc' } })).toMatchObject([
    { action: 'CREDIT_ADJUSTED', actorId: 'admin', before: { cents: 0 }, after: { cents: 1500 } }, { before: { cents: 1500 }, after: { cents: 1000 } }]);
  for (const cents of [0, -5, 1.5]) await expect(redeem(id, cents)).rejects.toThrow('valid amount');
});

it('expires nothing while the switch is off, and only warned promotional value when it is on', async () => {
  const id = await user(), later = new Date(Date.now() + 120 * DAY);
  await issue(id);
  expect(await expireCredits(db, later)).toBe(0);
  expect((await creditSummary(db, id, later)).totalCents).toBe(10500);
  vi.stubEnv('OTW_CREDIT_EXPIRATION_ACTIVE', 'true');
  await expireCredits(db, later);
  expect((await db.mayneCreditLot.findFirstOrThrow({ where: { userId: id, kind: 'PROMO' } })).remainingCents).toBe(600);
  const send = vi.fn(async () => {});
  await sendExpiryNotices(db, send, new Date(Date.now() + 80 * DAY));
  expect(send).toHaveBeenCalledWith(expect.any(String), 600, expect.any(Date), expect.any(String));
  await expireCredits(db, later);
  expect(await creditSummary(db, id, later)).toMatchObject({ totalCents: 9900, promotionalCents: 0 });
});

it('the database itself refuses a negative balance', async () => {
  const id = await user();
  await issue(id);
  await expect(db.mayneCreditLot.updateMany({ where: { userId: id }, data: { remainingCents: -1 } })).rejects.toThrow();
});

it('a credit membership gets credit and an earlier membership keeps its miles', async () => {
  const plan = await db.membershipPlan.upsert({ where: { name: 'OTW BASIC' }, create: { name: 'OTW BASIC', monthlyServiceMiles: 60, rolloverCapMiles: 0 }, update: {} });
  const activate = (userId: string, invoiceId: string, metadata?: Record<string, string>) => activateMembershipAtomically({
    userId, invoiceId, subscriptionId: 'sub_' + userId, stripeCustomerId: 'cus_' + userId, status: 'ACTIVE', currentPeriodEnd: new Date(Date.now() + 30 * DAY),
    planRecord: plan, subscriptionMetadata: metadata, amountPaidCents: 9900,
  });
  const member = await user(), invoice = 'in_' + randomUUID();
  const sold = { creditModel: CREDIT_MODEL, creditCents: '10500', planName: 'OTW BASIC' };
  await Promise.all([activate(member, invoice, sold), activate(member, invoice, sold)]);
  expect(await balance(member)).toBe(10500);
  expect((await db.serviceMilesWallet.findUniqueOrThrow({ where: { userId: member } })).balanceMiles).toBe(0);
  await activate(member, 'in_' + randomUUID(), sold);
  expect(await balance(member)).toBe(21000);

  const earlier = await user();
  await activate(earlier, 'in_' + randomUUID());
  expect(await balance(earlier)).toBe(0);
  expect((await db.serviceMilesWallet.findUniqueOrThrow({ where: { userId: earlier } })).balanceMiles).toBe(plan.monthlyServiceMiles);
});
