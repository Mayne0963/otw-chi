import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/stripe/webhook/route';
import { creditSummary, redeemCredits, restoreCredits } from '@/lib/mayne-credits';
import { CREDIT_MODEL } from '@/lib/otw-config';
import { createRoute, invoiceRoute, previousPeriod, recordVisit, routeInvoiceLines, routeInvoicingActive, runRouteInvoicing, setRouteStatus } from '@/lib/route-billing';
import { config } from './fixtures/otw-config';
import { db } from './postgres';

const mocks = vi.hoisted(() => ({ signature: vi.fn(), charge: vi.fn(), invoice: vi.fn(), disputes: vi.fn(), subscription: vi.fn(), customer: vi.fn(), create: vi.fn(), item: vi.fn(), finalize: vi.fn() }));
vi.mock('@/lib/db', async () => ({ getPrisma: () => db }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: mocks.signature }) }));
vi.mock('@/lib/services/zapier', () => ({ sendZapierWebhook: vi.fn() }));
vi.mock('@/lib/stripe', async original => ({
  ...await original<typeof import('@/lib/stripe')>(),
  getStripe: () => ({
    charges: { retrieve: mocks.charge }, subscriptions: { retrieve: mocks.subscription }, customers: { create: mocks.customer }, invoiceItems: { create: mocks.item },
    invoices: { retrieve: mocks.invoice, create: mocks.create, finalizeInvoice: mocks.finalize },
    disputes: { list: async function* () { yield* mocks.disputes() ?? []; } },
  }),
}));
beforeEach(() => { vi.resetAllMocks(); vi.stubEnv('OTW_MAYNE_CREDITS_ACTIVE', 'true'); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(() => db.$disconnect());

async function send(type: string, object: object, id = 'evt_' + randomUUID()) {
  const payload = JSON.stringify({ id, type, object: 'event', livemode: false, created: 1797500100, data: { object } });
  mocks.signature.mockReturnValueOnce(Stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET! }));
  return (await POST(new Request('http://localhost/', { method: 'POST', body: payload }))).status;
}
async function member() {
  const key = randomUUID();
  const { id } = await db.user.create({ data: { email: key + '@example.invalid', neonAuthId: key } });
  const plan = await db.membershipPlan.upsert({ where: { name: 'OTW BASIC' }, create: { name: 'OTW BASIC' }, update: {} });
  await db.membershipPlan.update({ where: { id: plan.id }, data: { stripePriceId: 'price_basic_refund' } });
  const metadata = { userId: id, planName: 'OTW BASIC', creditModel: CREDIT_MODEL, creditCents: '10500' };
  const sub = { id: 'sub_' + key, customer: 'cus_' + key, status: 'active', metadata, items: { data: [{ price: { id: 'price_basic_refund' } }] } };
  const invoice = { id: 'in_' + key, object: 'invoice', subscription: sub.id, customer: sub.customer, amount_paid: 9900, currency: 'usd', status: 'paid' };
  const charge = { id: 'ch_' + key, object: 'charge', livemode: false, invoice: invoice.id, amount_captured: 9900, amount_refunded: 0, currency: 'usd', disputed: false, metadata: {} };
  mocks.subscription.mockImplementation(async () => sub);
  mocks.charge.mockImplementation(async () => ({ ...charge }));
  mocks.invoice.mockImplementation(async () => ({ id: invoice.id, subscription_details: { metadata } }));
  const refund = (cents: number) => { charge.amount_refunded = cents; return send('charge.refunded', charge); };
  return { id, charge, invoice, refund, pay: () => send('invoice.paid', invoice) };
}
const balance = async (id: string) => (await creditSummary(db, id)).totalCents;
const spend = (id: string, cents: number, key: string = randomUUID()) => db.$transaction(tx => redeemCredits(tx, { userId: id, key, requestedCents: cents, reference: 'fixture' })).then(() => key);
const reversal = (m: { invoice: { id: string } }) => db.membershipCreditReversal.findUnique({ where: { invoiceId: m.invoice.id } });

it('a partial refund removes its share, and repeats change nothing', async () => {
  const m = await member();
  expect(await m.pay()).toBe(200);
  expect(await balance(m.id)).toBe(10500);
  const id = 'evt_' + randomUUID();
  m.charge.amount_refunded = 4950;
  expect(await Promise.all([1, 2, 3].map(() => send('charge.refunded', m.charge, id)))).toEqual([200, 200, 200]);
  expect(await m.refund(4950)).toBe(200);
  expect(await balance(m.id)).toBe(5250);
  await m.refund(9900);
  expect(await balance(m.id)).toBe(0);
  expect(await reversal(m)).toMatchObject({ removedCents: 10500, shortfallCents: 0 });
  // What is left is valued at the cash still held.
  const half = await member(); await half.pay(); await half.refund(4950);
  expect((await db.mayneCreditLot.findFirstOrThrow({ where: { userId: half.id } }))).toMatchObject({ issuanceCollectedCents: 9573 - 4950, issuanceValueCents: 5250 });
});

it('a refund that arrives before the payment still counts', async () => {
  const m = await member();
  expect(await m.refund(9900)).toBe(200);
  expect(await m.pay()).toBe(200);
  expect(await balance(m.id)).toBe(0);
});

it('late, older refund events cannot undo a newer total', async () => {
  const m = await member();
  await m.pay(); await m.refund(9900);
  await send('charge.refunded', { ...m.charge, amount_refunded: 1000 });
  expect(await balance(m.id)).toBe(0);
});

it('credit already spent becomes an exception, and returning that service does not revive it', async () => {
  const m = await member();
  await m.pay();
  const key = await spend(m.id, 7000);
  await m.refund(9900);
  expect(await balance(m.id)).toBe(0);
  expect(await reversal(m)).toMatchObject({ removedCents: 3500, shortfallCents: 7000 });
  await db.$transaction(tx => restoreCredits(tx, { redemptionKey: key, key: randomUUID(), cents: 5000, reason: 'Service refund' }));
  expect(await balance(m.id)).toBe(0);
  expect(await reversal(m)).toMatchObject({ removedCents: 8500, shortfallCents: 2000 });
  expect(await db.otwAuditEvent.count({ where: { subjectId: m.id, action: 'CREDIT_REVERSAL_SHORTFALL' } })).toBe(2);
});

it('a dispute holds the credit, winning returns it, and a failed refund returns it', async () => {
  const m = await member();
  await m.pay();
  m.charge.disputed = true;
  mocks.disputes.mockReturnValue([{ status: 'needs_response', amount: 9900 }]);
  expect(await send('charge.dispute.created', { object: 'dispute', id: 'dp_1', charge: m.charge.id })).toBe(200);
  expect(await balance(m.id)).toBe(0);
  mocks.disputes.mockReturnValue([{ status: 'won', amount: 9900 }]);
  await send('charge.dispute.closed', { object: 'dispute', id: 'dp_1', charge: m.charge.id });
  expect(await balance(m.id)).toBe(10500);
  await m.refund(9900);
  m.charge.amount_refunded = 0;
  const refund = { id: 're_' + randomUUID(), object: 'refund', amount: 9900, currency: 'usd', charge: m.charge.id, payment_intent: null, balance_transaction: null, created: 1797500000, status: 'failed' };
  expect(await send('refund.failed', refund)).toBe(200);
  expect(await balance(m.id)).toBe(10500);
});

it('a provider failure is retried later without a partial change', async () => {
  const m = await member();
  await m.pay();
  mocks.charge.mockRejectedValueOnce(new Error('Stripe unavailable'));
  const id = 'evt_' + randomUUID();
  m.charge.amount_refunded = 9900;
  expect(await send('charge.refunded', m.charge, id)).toBe(500);
  expect(await balance(m.id)).toBe(10500);
  expect(await send('charge.refunded', m.charge, id)).toBe(200);
  expect(await balance(m.id)).toBe(0);
});

it('spending and refunding together never lose or invent credit', async () => {
  const m = await member();
  await m.pay();
  m.charge.amount_refunded = 9900;
  const attempt = async () => { for (let i = 0; i < 6; i++) try { return await spend(m.id, 3500); } catch { /* retry the conflict */ } };
  await Promise.all([attempt(), send('charge.refunded', m.charge), attempt(), send('charge.refunded', m.charge)]);
  const row = (await reversal(m))!;
  const spent = await db.mayneCreditOperation.aggregate({ where: { userId: m.id, type: 'REDEEM' }, _sum: { appliedCents: true } });
  expect(await balance(m.id)).toBe(0);
  expect(row.removedCents + (spent._sum.appliedCents ?? 0)).toBe(10500);
  expect(row.shortfallCents).toBe(spent._sum.appliedCents ?? 0);
});

it('refunds for anything else are left alone', async () => {
  const m = await member();
  mocks.invoice.mockResolvedValue({ id: m.invoice.id, subscription_details: { metadata: { userId: m.id } } });
  expect(await m.refund(9900)).toBe(200);
  expect(await reversal(m)).toBeNull();
});

const owner = { id: 'owner', owner: true };
const active = { config, version: 1 };
const contact = { businessName: 'Fixture Labs', contactName: 'Pat', contactEmail: 'pat@example.invalid', plan: 'STARTER', startsOn: '2026-10-01' };
const visit = (extra: object = {}) => ({ id: randomUUID(), servedOn: '2026-12-07', miles: 30, minutes: 110, stops: 6, ...extra });

it('only the owner can start a route whose full month is below the floor', async () => {
  const good = await createRoute(db, active, 'admin', { ...contact, unpaidMilesPerVisit: 8 });
  await expect(recordVisit(db, good.id, 'admin', visit())).rejects.toThrow('not active');
  expect((await setRouteStatus(db, good.id, { id: 'admin', owner: false }, 'ACTIVE', 'Signed agreement')).status).toBe('ACTIVE');
  const bad = await createRoute(db, active, 'admin', { ...contact, unpaidMilesPerVisit: 90 });
  await expect(setRouteStatus(db, bad.id, { id: 'admin', owner: false }, 'ACTIVE', 'Signed agreement')).rejects.toThrow('Only the owner');
  expect(await setRouteStatus(db, bad.id, owner, 'ACTIVE', 'Trial month for a large client')).toMatchObject({ overrideReason: 'Trial month for a large client' });
  await expect(createRoute(db, active, 'admin', { ...contact, startsOn: '2026-10-15', unpaidMilesPerVisit: 1 })).rejects.toThrow('first of a month');
  await db.businessRoute.updateMany({ data: { status: 'ENDED' } });
});

it('bills only extra work that happened and was approved', () => {
  const terms = { visitsPerWeek: 1, milesPerMonth: 130, minutesPerVisit: 120, stopsPerVisit: 8, includedWaitingMinutes: 20, mileCents: 300, stopCents: 1000, hourCents: 6000 };
  const day = (mileTenths: number, minutes: number, stops: number, approved = [0, 0, 0]) => ({ mileTenths, minutes, stops, approvedMileTenths: approved[0], approvedMinutes: approved[1], approvedStops: approved[2] });
  expect(routeInvoiceLines(52000, terms, Array(5).fill(day(260, 120, 8))).totalCents).toBe(52000);
  expect(routeInvoiceLines(52000, terms, Array(5).fill(day(300, 150, 10)))).toMatchObject({ totalCents: 52000, unapprovedMiles: 20 });
  expect(routeInvoiceLines(52000, terms, [day(1400, 150, 10, [9999, 9999, 9999])]).totalCents).toBe(52000 + 3000 + 2000 + 3000);
});

it('sandbox invoicing runs once a month, resumes after a failure, and settles once', async () => {
  expect(routeInvoicingActive({ OTW_ROUTE_INVOICING: 'sandbox', STRIPE_SECRET_KEY: 'sk_live_x' })).toBe(false);
  expect(routeInvoicingActive({ OTW_ROUTE_INVOICING: 'true', STRIPE_SECRET_KEY: 'sk_test_x' })).toBe(false);
  expect(previousPeriod(new Date('2027-01-01T03:00:00Z'))).toBe('2026-11');
  expect(previousPeriod(new Date('2027-01-01T12:00:00Z'))).toBe('2026-12');
  const route = await createRoute(db, active, 'admin', { ...contact, unpaidMilesPerVisit: 8 });
  await setRouteStatus(db, route.id, owner, 'ACTIVE', 'Signed agreement');
  const first = visit({ miles: 140, approvedMiles: 10, approvalNote: 'Pat, by email December 6' });
  await Promise.all([recordVisit(db, route.id, 'admin', first), recordVisit(db, route.id, 'admin', first)]);
  const now = new Date('2027-01-02T16:00:00Z');
  expect(await runRouteInvoicing(db, now)).toBe(0);
  vi.stubEnv('OTW_ROUTE_INVOICING', 'sandbox');
  mocks.customer.mockResolvedValue({ id: 'cus_route', livemode: false });
  mocks.create.mockResolvedValue({ id: 'in_route', livemode: false, status: 'draft' });
  mocks.invoice.mockResolvedValue({ id: 'in_route', livemode: false, status: 'draft' });
  mocks.item.mockRejectedValueOnce(new Error('secret detail')).mockResolvedValue({});
  mocks.finalize.mockResolvedValue({ id: 'in_route', livemode: false, total: 55000 });
  await runRouteInvoicing(db, now);
  const row = () => db.businessRouteInvoice.findUniqueOrThrow({ where: { routeId_period: { routeId: route.id, period: '2026-12' } } });
  expect(await row()).toMatchObject({ status: 'PREPARED', totalCents: 55000, lastError: 'Stripe request failed' });
  await runRouteInvoicing(db, now); await runRouteInvoicing(db, now);
  expect(await row()).toMatchObject({ status: 'OPEN', livemode: false, lastError: null });
  expect(mocks.create).toHaveBeenCalledTimes(1);
  expect(mocks.create.mock.calls[0][0]).toMatchObject({ collection_method: 'send_invoice', auto_advance: false });
  await expect(recordVisit(db, route.id, 'admin', visit())).rejects.toThrow('already invoiced');
  const paid = { id: 'in_route', object: 'invoice', status: 'paid', currency: 'usd', amount_paid: 55000, metadata: { purpose: 'otw_route_invoice', routeInvoiceId: (await row()).id } };
  expect(await send('invoice.paid', { ...paid, amount_paid: 100 })).toBe(500);
  expect([await send('invoice.paid', paid), await send('invoice.paid', paid)]).toEqual([200, 200]);
  expect((await row()).status).toBe('PAID');
  expect(await invoiceRoute(db, route.id, '2026-12')).toMatchObject({ status: 'PAID' });
  await db.businessRoute.updateMany({ data: { status: 'ENDED' } });
});
