import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { requestPayoutAction, cancelPayoutRequestAction } from '@/app/actions/driver';
import { reserveDriverPayout, settleDriverPayout } from '@/lib/driver-payout';
import { reconcileDriverStripeTransfer, startDriverStripeTransfer } from '@/lib/driver-stripe-transfer';
import { db } from './postgres';

const { currentUser, retrieve, create, list } = vi.hoisted(() => ({
  currentUser: vi.fn(), retrieve: vi.fn(), create: vi.fn(), list: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/roles', () => ({ getCurrentUser: currentUser }));
vi.mock('@/lib/db', async () => {
  const { db } = await import('./postgres');
  return { getPrisma: () => db, prisma: db };
});
vi.mock('@/lib/stripe', async (original) => ({
  ...await original<typeof import('@/lib/stripe')>(),
  getStripe: () => ({ v2: { core: { accounts: { retrieve } } }, transfers: { create, list } }),
}));

async function fixture() {
  const id = randomUUID();
  const user = await db.user.create({
    data: {
      id, neonAuthId: id, email: id + '@example.invalid', role: 'DRIVER',
      driverProfile: { create: {} },
      driverEarnings: { create: { amount: 4200, amountCents: 4200, status: 'available' } },
    },
  });
  currentUser.mockResolvedValue(user);
  return user;
}

function verifiedDestination(driverId: string) {
  const destination = 'acct_test_driver';
  vi.stubEnv(`STRIPE_CONNECT_ACCOUNT_${driverId.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`, destination);
  retrieve.mockResolvedValue({
    id: destination, metadata: { driverId },
    configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { status: 'active' } } } } },
  });
  return destination;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('OTW_STRIPE_DRIVER_PAYOUTS_ACTIVE', 'false');
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'false');
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.$disconnect());

it('reserves earnings once across simultaneous driver actions and supports manual cancellation', async () => {
  const driver = await fixture();
  await Promise.all(Array.from({ length: 3 }, () => requestPayoutAction(new FormData())));
  const payouts = await db.driverPayout.findMany({ where: { driverId: driver.id } });
  expect(payouts).toMatchObject([{ totalCents: 4200, status: 'processing', payoutMethod: 'manual' }]);
  const form = new FormData();
  form.set('payoutId', payouts[0].id);
  await cancelPayoutRequestAction(form);
  expect(await db.driverPayout.findUnique({ where: { id: payouts[0].id } })).toMatchObject({ status: 'failed' });
  expect(await reserveDriverPayout(driver.id)).toMatchObject({ totalCents: 4200, status: 'processing' });
});

it('holds an uncertain transfer, blocks manual status changes and reconciles matching Stripe evidence once', async () => {
  const driver = await fixture();
  const payout = (await reserveDriverPayout(driver.id))!;
  const destination = verifiedDestination(driver.id);
  expect(await startDriverStripeTransfer(payout.id)).toBe('disabled');
  expect(retrieve).not.toHaveBeenCalled();

  vi.stubEnv('OTW_STRIPE_DRIVER_PAYOUTS_ACTIVE', 'true');
  create.mockRejectedValue(new Error('Simulated missing response'));
  const attempts = await Promise.all([startDriverStripeTransfer(payout.id), startDriverStripeTransfer(payout.id)]);
  expect(attempts.sort()).toEqual(['needs_reconciliation', 'unavailable']);
  expect(create).toHaveBeenCalledTimes(1);
  expect(await settleDriverPayout(payout.id, driver.id, 'manual', 'failed')).toBe(false);
  expect(await settleDriverPayout(payout.id, driver.id, 'manual', 'paid')).toBe(false);
  expect(await reserveDriverPayout(driver.id)).toMatchObject({ id: payout.id, payoutMethod: 'stripe' });

  const transfer = {
    id: 'tr_synthetic', amount: 4200, currency: 'usd', destination,
    transfer_group: payout.id, metadata: { payoutId: payout.id, driverId: driver.id },
    reversed: false, amount_reversed: 0,
  };
  list.mockResolvedValueOnce({ has_more: false, data: [{ ...transfer, destination: 'acct_other' }] });
  expect(await reconcileDriverStripeTransfer(payout.id)).toBe('needs_reconciliation');
  list.mockResolvedValue({ has_more: false, data: [transfer] });
  expect(await reconcileDriverStripeTransfer(payout.id)).toBe('paid');
  expect(await reconcileDriverStripeTransfer(payout.id)).toBe('unavailable');
  expect(await db.driverPayout.findUnique({ where: { id: payout.id } })).toMatchObject({ status: 'paid', payoutMethod: 'stripe' });
  expect(await reserveDriverPayout(driver.id)).toBeNull();
  expect(create).toHaveBeenCalledTimes(1);
});

it('rejects a connected account whose driver ownership is different', async () => {
  const driver = await fixture();
  const payout = (await reserveDriverPayout(driver.id))!;
  const destination = verifiedDestination(driver.id);
  vi.stubEnv('OTW_STRIPE_DRIVER_PAYOUTS_ACTIVE', 'true');
  retrieve.mockResolvedValue({ id: destination, metadata: { driverId: 'different-account-owner' } });
  expect(await startDriverStripeTransfer(payout.id)).toBe('unverified_account');
  expect(create).not.toHaveBeenCalled();
  expect(await db.driverPayout.findUnique({ where: { id: payout.id } })).toMatchObject({ payoutMethod: 'manual' });
});
