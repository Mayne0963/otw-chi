import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from './postgres';
import { DRIVER_COMPLIANCE_LABELS, missingRepresentativeChecks } from '@/lib/driver-compliance';
import { creditSummary, issueMembershipCredits } from '@/lib/mayne-credits';
import { config as fixture } from './fixtures/otw-config';
import { DEFAULT_OTW_CONFIG } from '@/lib/otw-config';

// Larger limits keep the money examples readable. The default limits have their own test.
const config = { ...fixture, extend: { ...fixture.extend, limitCents: 25000, organizationLimitCents: 50000 } };
import * as extend from '@/lib/otw-extend';
import { cancelQuote, completeQuote, createServiceQuote, decideQuote, findQuoteByToken, publicQuote, recordQuotePayment, refundQuoteCredits } from '@/lib/service-quotes';
import type { DriverComplianceKind } from '@prisma/client';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', async () => ({ getPrisma: () => db }));
beforeEach(async () => {
  vi.stubEnv('OTW_MAYNE_CREDITS_ACTIVE', 'true');
  vi.stubEnv('OTW_EXTEND_ACTIVE', 'true');
  vi.stubEnv('OTW_EXTEND_CLEARED', 'true');
  await db.extendAdvance.deleteMany();
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.$disconnect());

const DAY = 86_400_000;
const service = { serviceType: 'FOOD' as const, serviceMiles: 8, serviceAt: new Date('2027-03-10T17:00:00Z') };
const user = async () => (await db.user.create({ data: { email: randomUUID() + '@example.invalid', neonAuthId: randomUUID() } })).id;
const lead = async (userId: string, websitePriceCents = 3500) => (await db.otwLead.create({
  data: { interestType: 'SERVICE_REQUEST', metadata: { bookingFingerprint: 'fixture', userId, websitePriceCents } } })).id;
const make = (leadId: string, priceCents = 3500, extra: object = {}) =>
  createServiceQuote(db, { version: 0, config }, { leadId, actorId: 'admin', service, priceCents, validHours: 24, route: { drivingMiles: 10, drivingMinutes: 20 }, ownerApproved: true, ...extra });
const credit = (userId: string, valueCents = 10500, collectedCents = 9900, now = new Date()) => db.$transaction(tx =>
  issueMembershipCredits(tx, { userId, invoiceId: 'in_' + randomUUID(), valueCents, collectedCents, config, now }));
const balance = async (id: string) => (await creditSummary(db, id)).totalCents;

it('needs a reason below the floor and a customer note above the estimate', async () => {
  const id = await lead(await user(), 3500);
  await expect(make(id, 1900)).rejects.toThrow('below the floor');
  await expect(make(id, 4200)).rejects.toThrow('above the customer');
  await expect(make(id, -5)).rejects.toThrow('valid price');
  await expect(make(id, 1900, { ownerApproved: false, overrideReason: 'Approved first-order courtesy' })).rejects.toThrow('Only the owner');
  await expect(make(id, 3500, { route: undefined })).rejects.toThrow('there and back');
  await expect(createServiceQuote(db, { version: 1, config: DEFAULT_OTW_CONFIG }, { leadId: id, actorId: 'admin', service, priceCents: 9000, validHours: 24, route: { drivingMiles: 10, drivingMinutes: 20 } })).rejects.toThrow('real costs');
  const { quote } = await make(id, 1900, { overrideReason: 'Approved first-order courtesy' });
  expect(await db.otwAuditEvent.findFirst({ where: { subjectId: quote.id } })).toMatchObject({ action: 'QUOTE_BELOW_FLOOR', reason: 'Approved first-order courtesy' });
  const next = await make(id, 4200, { customerNote: 'The pickup is farther out than the estimate assumed.' });
  expect((await db.serviceQuote.findUniqueOrThrow({ where: { id: quote.id } })).status).toBe('REPLACED');
  const shown = JSON.stringify(publicQuote((await findQuoteByToken(db, next.token))!));
  expect(shown).toContain('farther out');
  expect(shown).not.toMatch(/floor|margin|labor|override|contribution|directCents/i);
});

it('accepts once, applies credit for the owner only, and splits the rest', async () => {
  const owner = await user(); await credit(owner, 2400, 2300);
  const { quote, token } = await make(await lead(owner));
  await expect(decideQuote(db, token, 'ACCEPT', { useCredits: true, viewerId: await user() })).rejects.toThrow('Sign in');
  await expect(decideQuote(db, token, 'ACCEPT', { useCredits: true })).rejects.toThrow('Sign in');
  await Promise.all([1, 2, 3].map(() => decideQuote(db, token, 'ACCEPT', { useCredits: true, viewerId: owner })));
  expect(await db.serviceQuote.findUniqueOrThrow({ where: { id: quote.id } })).toMatchObject({ status: 'ACCEPTED', creditsCents: 2400, dueCents: 1100, paidAt: null });
  expect(await balance(owner)).toBe(0);
  await expect(decideQuote(db, token, 'DECLINE')).rejects.toThrow('no longer open');
  await expect(recordQuotePayment(db, quote.id, 'admin', 3500)).rejects.toThrow('must match');
  await recordQuotePayment(db, quote.id, 'admin', 1100);
  await expect(recordQuotePayment(db, quote.id, 'admin', 1100)).rejects.toThrow('already paid');
});

it('returns credit when canceled, and by part after completion', async () => {
  const owner = await user(); await credit(owner);
  const first = await make(await lead(owner));
  await decideQuote(db, first.token, 'ACCEPT', { useCredits: true, viewerId: owner });
  expect(await balance(owner)).toBe(7000);
  await cancelQuote(db, first.quote.id, 'admin', 'Customer canceled');
  expect(await balance(owner)).toBe(10500);

  const second = await make(await lead(owner));
  await decideQuote(db, second.token, 'ACCEPT', { useCredits: true, viewerId: owner });
  const done = await completeQuote(db, second.quote.id, 'admin', { drivingMiles: 16, minutes: 95, otherCents: 0, paymentMethod: 'CASH' });
  // 16 miles and 95 minutes cost $38.07; this credit brought in $31.91.
  expect(done.actuals).toMatchObject({ directCents: 3807, revenueCents: 3191, contributionCents: -616, sustainable: false });
  expect(done.priceCents).toBe(3500);
  await refundQuoteCredits(db, second.quote.id, { cents: 1000, key: randomUUID(), actorId: 'admin', reason: 'Late delivery' });
  expect(await balance(owner)).toBe(8000);
  await expect(refundQuoteCredits(db, second.quote.id, { cents: 2501, key: randomUUID(), actorId: 'admin', reason: 'Late delivery' })).rejects.toThrow('more than');
});

it('does not accept an expired or unknown quote, or apply credit while the switch is off', async () => {
  const owner = await user(); await credit(owner);
  const { quote, token } = await make(await lead(owner));
  vi.stubEnv('OTW_MAYNE_CREDITS_ACTIVE', 'false');
  await expect(decideQuote(db, token, 'ACCEPT', { useCredits: true, viewerId: owner })).rejects.toThrow();
  await db.serviceQuote.update({ where: { id: quote.id }, data: { expiresAt: new Date(0) } });
  await expect(decideQuote(db, token, 'ACCEPT')).rejects.toThrow('expired');
  await expect(decideQuote(db, 'x'.repeat(43), 'ACCEPT')).rejects.toThrow('not available');
});

async function representative() {
  const userId = await user();
  const driver = await db.driverProfile.create({ data: { userId } });
  for (const kind of Object.keys(DRIVER_COMPLIANCE_LABELS) as DriverComplianceKind[]) {
    await db.driverComplianceReview.create({ data: { driverId: driver.id, kind, expiresAt: new Date(Date.now() + 90 * DAY), verifiedById: 'admin' } });
  }
  return { id: driver.id, userId };
}
async function member(planName = 'OTW BLACK', { days = 100, services = 10, limitCents = 10000, credits = 45600, prepaid = true } = {}) {
  const id = await user();
  const plan = await db.membershipPlan.upsert({ where: { name: planName }, create: { name: planName }, update: {} });
  await db.membershipSubscription.create({ data: { userId: id, planId: plan.id, status: 'ACTIVE', currentPeriodEnd: new Date(Date.now() + 20 * DAY) } });
  for (let age = days; age > 0; age -= 30) await credit(id, credits, 42900, new Date(Date.now() - age * DAY));
  for (let i = 0; i < services; i++) {
    const { quote } = await make(await lead(id));
    await db.serviceQuote.update({ where: { id: quote.id }, data: { status: 'COMPLETED', paidAt: new Date(Date.now() + (prepaid ? -1000 : 1000)), completedAt: new Date() } });
  }
  if (limitCents) await extend.reviewExtendAccount(db, config, { userId: id, actorId: 'admin', status: 'APPROVED', limitCents, reason: 'Checks complete', identity: true, address: true, backupPayment: true, standing: true });
  return id;
}
const items = (maxCents: number) => [{ name: 'Groceries', quantity: 1, maxCents }];
const request = (userId: string, cents = 8000, extra: object = {}) => extend.requestAdvance(db, config, { userId, category: 'GROCERY', items: items(cents), ceilingCents: cents, approved: true, ...extra });
const receipt = (totalCents: number) => ({ merchant: 'Fixture Market', receiptReference: 'R-100', totalCents, substitutionsApproved: true });

it('Extend is off unless its switch is on', async () => {
  vi.stubEnv('OTW_EXTEND_CLEARED', 'false');
  expect(() => request('anyone')).toThrow('not available');
  vi.stubEnv('OTW_EXTEND_CLEARED', 'true'); vi.stubEnv('OTW_EXTEND_ACTIVE', 'false');
  expect(() => request('anyone')).toThrow('not available');
  expect(() => extend.approveAdvance(db, config, 'x', 'admin', 'x')).toThrow('not available');
  expect(() => extend.recordCollection(db, 'x', 'admin', { key: 'k', cents: 1 })).toThrow('not available');
});

it('checks every eligibility rule and both plan limits', async () => {
  const check = async (id: string) => (await extend.extendEligibility(db, id, config)).missing;
  expect(await check(await user())).toHaveLength(8);
  expect(await check(await member('OTW ELITE'))).toContain('Active OTW BLACK membership');
  expect(await check(await member('OTW BLACK', { days: 80 }))).toEqual(['90 days of active, paid membership']);
  expect(await check(await member('OTW BLACK', { services: 9 }))).toEqual(['10 completed services paid in advance']);
  expect(await check(await member('OTW BLACK', { prepaid: false }))).toEqual(['10 completed services paid in advance']);
  expect(await check(await member('OTW BLACK', { limitCents: 0 }))).toContain('Approved by OTW');
  const elite = await member('OTW BLACK', { limitCents: 10000 });
  await expect(request(elite, 10001)).rejects.toThrow('above your approved limit');
  await request(elite, 10000);
  await expect(request(elite, 1000)).rejects.toThrow('No open advance');
  expect(fixture.extend).toMatchObject({ limitCents: 10000, organizationLimitCents: 25000 });
  const strict = await member('OTW BLACK', { limitCents: 10000 });
  await expect(extend.requestAdvance(db, fixture, { userId: strict, category: 'GROCERY', items: items(10001), ceilingCents: 10001, approved: true })).rejects.toThrow('above your approved limit');
  expect(() => extend.reviewExtendAccount(db, fixture, { userId: strict, actorId: 'admin', status: 'APPROVED', limitCents: 10001, reason: 'Too high', identity: true, address: true, backupPayment: true, standing: true })).toThrow('limit');
  expect(() => extend.reviewExtendAccount(db, config, { userId: elite, actorId: elite, status: 'APPROVED', limitCents: 1, reason: 'Self approval', identity: true, address: true, backupPayment: true, standing: true })).toThrow('Someone else');
}, 20_000);

it('refuses cash equivalents and restricted goods but not ordinary groceries', async () => {
  for (const name of ['Visa gift card', 'Giftcards', 'ATM withdrawal', 'Case of beer', 'Money order', 'Cigarettes', 'Cash app transfer', 'Casino chips']) {
    expect(extend.isProhibitedPurchase(name), name).toBe(true);
  }
  for (const name of ['Potato chips', 'Milk and eggs', 'Birthday card', 'Ginger ale', 'Paper towels']) expect(extend.isProhibitedPurchase(name), name).toBe(false);
  expect(() => request('anyone', 100, { items: [{ name: 'Bread', quantity: 1, maxCents: 100, substitute: 'gift card' }] })).toThrow('cannot be purchased');
  expect(() => request('anyone', 100, { approved: false })).toThrow('Approve');
});

it('settles $200 of merchandise and $100 of service by cash, by credit, or split', async () => {
  for (const [balanceCents, credits, cash] of [[10000, 10000, 20000], [0, 0, 30000], [4000, 4000, 26000]]) {
    const id = await member('OTW BLACK', { limitCents: 25000, credits: 45600 });
    await db.mayneCreditLot.updateMany({ where: { userId: id }, data: { remainingCents: 0 } });
    if (balanceCents) await credit(id, balanceCents, balanceCents);
    const { quote, token } = await make(await lead(id, 10000), 10000);
    await decideQuote(db, token, 'ACCEPT', balanceCents ? { useCredits: true, viewerId: id } : {});
    const advance = await request(id, 20000, { quoteId: quote.id });
    const rep = await representative();
    await extend.approveAdvance(db, config, advance.id, 'admin', rep.id);
    await expect(extend.recordPurchase(db, advance.id, 'admin', receipt(20001))).rejects.toThrow('above the approved');
    const bought = await extend.recordPurchase(db, advance.id, 'admin', receipt(20000));
    expect([bought.creditsCents, extend.extendDueCents(bought)]).toEqual([credits, cash]);
    await expect(extend.recordCollection(db, advance.id, rep.userId, { key: randomUUID(), cents: cash - 1 })).rejects.toThrow('exact amount');
    const key = randomUUID();
    await Promise.all([1, 2].map(() => extend.recordCollection(db, advance.id, rep.userId, { key, cents: cash })));
    await expect(extend.recordCollection(db, advance.id, rep.userId, { key: randomUUID(), cents: cash })).rejects.toThrow('already recorded');
    await expect(extend.reconcile(db, advance.id, rep.userId, cash)).rejects.toThrow('Someone else');
    await expect(extend.reconcile(db, advance.id, 'admin', cash - 500)).rejects.toThrow('Explain');
    expect((await extend.reconcile(db, advance.id, 'admin', cash - 500, 'Cash was $5 short')).status).toBe('DISCREPANCY');
    await expect(request(id)).rejects.toThrow('No open advance');
    expect(await extend.reconcile(db, advance.id, 'admin', cash)).toMatchObject({ status: 'RECONCILED', openForUserId: null });
    // Merchandise never becomes service revenue.
    expect((await db.serviceQuote.findUniqueOrThrow({ where: { id: quote.id } }))).toMatchObject({ priceCents: 10000, paidAt: expect.any(Date) });
    expect(await db.otwAuditEvent.count({ where: { subjectId: advance.id } })).toBe(6);
  }
}, 30_000);

it('holds the company limit when approvals arrive together, and frees it after a return', async () => {
  const limited = { ...config, extend: { ...config.extend, organizationLimitCents: 15000 } };
  const rep = await representative();
  const advances = [await request(await member()), await request(await member())];
  const results = await Promise.allSettled(advances.map(a => extend.approveAdvance(db, limited, a.id, 'admin', rep.id)));
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  const [won, waiting] = results[0].status === 'fulfilled' ? advances : [advances[1], advances[0]];
  await extend.recordPurchase(db, won.id, 'admin', receipt(7000));
  await extend.recordFailedPayment(db, won.id, 'admin', 'Customer did not pay');
  expect((await db.extendAccount.findUniqueOrThrow({ where: { userId: won.userId } })).status).toBe('SUSPENDED');
  await expect(extend.recordReturn(db, won.id, 'admin', 7001, 'Returned to store')).rejects.toThrow('more than');
  await extend.recordReturn(db, won.id, 'admin', 2000, 'Returned to store');
  expect(await extend.recordReturn(db, won.id, 'admin', 5000, 'Returned to store')).toMatchObject({ status: 'RETURNED', openForUserId: null });
  await extend.approveAdvance(db, limited, waiting.id, 'admin', rep.id);
  await extend.cancelAdvance(db, waiting.id, 'admin', 'Customer canceled');
  await expect(extend.recordPurchase(db, waiting.id, 'admin', receipt(100))).rejects.toThrow('not available');
}, 20_000);

it('only a representative with every current check can be assigned', async () => {
  const rep = await representative();
  expect(await missingRepresentativeChecks(db, rep.id)).toEqual([]);
  await db.driverComplianceReview.updateMany({ where: { driverId: rep.id, kind: 'IDENTITY' }, data: { revokedAt: new Date(), revokedById: 'admin' } });
  const advance = await request(await member());
  await expect(extend.approveAdvance(db, config, advance.id, 'admin', rep.id)).rejects.toThrow('not passed every check');
}, 20_000);
