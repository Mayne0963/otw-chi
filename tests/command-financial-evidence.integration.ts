import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { afterAll, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/admin/otw/analytics/summary/route';
import { readCommandFinancialEvidence } from '@/lib/command-financial-evidence';
import { db } from './postgres';

const { requireRole } = vi.hoisted(() => ({ requireRole: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth', () => ({ requireRole }));
vi.mock('@/lib/db', async () => {
  const { db } = await import('./postgres');
  return { getPrisma: () => db };
});

afterAll(() => db.$disconnect());

it('reconciles maintenance and receipt evidence without counting test, unclassified or out-of-period funds as live', async () => {
  const day = 86_400_000;
  const asOf = new Date(Date.UTC(2099, 2, 20, 12, 0, 0) + (await db.fleetVehicle.count()) * 100 * day);
  const offset = (ms: number) => new Date(asOf.getTime() + ms);
  const id = randomUUID();
  const user = await db.user.create({ data: { email: id + '@example.invalid', neonAuthId: id } });
  const [first, second] = await Promise.all([
    db.fleetVehicle.create({ data: { code: id + '-1', label: 'Synthetic van' } }),
    db.fleetVehicle.create({ data: { code: id + '-2', label: 'Synthetic car', status: 'RETIRED' } }),
  ]);

  const work = (vehicleId: string, cost: number | null, closedAt: Date, outcome: 'COMPLETED' | 'CANCELED' = 'COMPLETED') => ({
    vehicleId, summary: 'Synthetic work', startsAt: offset(-40 * day), endsAt: offset(-39 * day),
    recordedById: user.id, closedAt, closedById: user.id, outcome, actualCostCents: cost,
  });
  await db.fleetMaintenanceWindow.createMany({ data: [
    work(first.id, 4210, offset(-30 * day)),
    work(first.id, null, offset(-100)),
    work(second.id, 0, offset(-2 * day)),
    work(second.id, 390, offset(-day)),
    work(second.id, null, offset(-day), 'CANCELED'),
    work(first.id, 9999, offset(-30 * day - 1)),
    work(first.id, 9999, asOf),
  ] });
  const receipt = (amountCents: number, changes: Partial<Prisma.PaymentTransactionCreateManyInput> = {}) => ({
    userId: user.id, stripeReference: 'synthetic_' + randomUUID(), status: 'SUCCEEDED',
    provider: 'STRIPE', currency: 'usd', amountCents, metadata: { livemode: true }, createdAt: offset(-day),
    ...changes,
  });
  await db.paymentTransaction.createMany({ data: [
    receipt(1200, { createdAt: offset(-30 * day) }),
    receipt(700),
    receipt(499, { metadata: { livemode: false } }),
    receipt(333, { metadata: {} }),
    receipt(111, { metadata: { livemode: 'true' } }),
    receipt(7000, { status: 'FAILED' }),
    receipt(7000, { provider: 'NATIVE' }),
    receipt(7000, { currency: 'cad' }),
    receipt(7000, { stripeReference: null }),
    receipt(7000, { createdAt: offset(-30 * day - 1) }),
    receipt(7000, { createdAt: asOf }),
  ] });

  const refund = (amountMinor: number, changes: Partial<Prisma.StripeRefundCreateManyInput> = {}) => ({
    stripeAccountId: 'platform', livemode: true, stripeRefundId: 're_' + randomUUID(),
    amountMinor, currency: 'usd', status: 'succeeded',
    stripeCreatedAt: offset(-day), lastStripeEventAt: offset(-day), lastStripeEventId: 'evt_' + randomUUID(),
    ...changes,
  });
  await db.stripeRefund.createMany({ data: [
    refund(2200, { stripeCreatedAt: offset(-30 * day) }),
    refund(100, { paymentIntentId: 'pi_prior_period' }),
    refund(50, { livemode: false }),
    refund(9000, { stripeAccountId: 'acct_synthetic' }),
    refund(9000, { currency: 'cad' }),
    refund(9000, { status: 'pending' }),
    refund(9000, { status: 'failed' }),
    refund(9000, { stripeCreatedAt: offset(-30 * day - 1) }),
    refund(9000, { stripeCreatedAt: asOf }),
  ] });

  const evidence = await readCommandFinancialEvidence(db, asOf);
  expect(evidence).toMatchObject({
    windowDays: 30,
    grossLiveReceiptCents: 1900,
    testReceiptCents: 499,
    liveRefundCents: 2300,
    liveRefundCount: 2,
    testRefundCents: 50,
    liveReceiptsLessRefundsCents: -400,
    unclassifiedReceiptCents: 444,
    unclassifiedReceiptCount: 2,
    maintenance: {
      costCents: 4600, completed: 4, missingCost: 1,
      byVehicle: [
        { vehicleId: first.id, completed: 2, missingCost: 1, costCents: 4210 },
        { vehicleId: second.id, completed: 2, missingCost: 0, costCents: 390 },
      ],
    },
  });

  requireRole.mockRejectedValueOnce(new Error('Forbidden'));
  expect((await GET()).status).toBe(403);
  requireRole.mockResolvedValueOnce({ id: user.id, role: 'ADMIN' });
  vi.setSystemTime(asOf);
  try {
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).financialEvidence).toEqual(evidence);
    expect(requireRole).toHaveBeenLastCalledWith(['ADMIN']);
  } finally {
    vi.useRealTimers();
  }
});
