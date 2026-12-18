import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST as refundRoute } from '@/app/api/admin/disputes/[confirmationId]/refund/route';
import { POST as reviewRoute } from '@/app/api/admin/disputes/[confirmationId]/resolve/route';
import { db } from './postgres';

const provider = vi.hoisted(() => ({
  intent: vi.fn(), charge: vi.fn(), create: vi.fn(), list: vi.fn(), retrieve: vi.fn(), requireRole: vi.fn(),
}));
vi.mock('@/lib/auth/roles', () => ({ requireRole: provider.requireRole }));
vi.mock('@/lib/db', () => ({ getPrisma: () => db }));
vi.mock('@/lib/stripe', () => ({
  getStripe: () => ({
    paymentIntents: { retrieve: provider.intent },
    charges: { retrieve: provider.charge },
    refunds: { create: provider.create, list: provider.list, retrieve: provider.retrieve },
  }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('OTW_STRIPE_DELIVERY_REFUNDS_ACTIVE', 'true');
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'false');
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fixture');
  provider.list.mockResolvedValue({ data: [], has_more: false });
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.$disconnect());

function post(body: object) {
  return new Request('http://localhost', {
    method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
  });
}

async function fixture() {
  const nonce = randomUUID();
  const customer = await db.user.create({ data: { email: nonce + '@example.invalid', neonAuthId: nonce } });
  const admin = await db.user.create({
    data: { email: 'admin-' + nonce + '@example.invalid', neonAuthId: 'admin-' + nonce, role: 'ADMIN' },
  });
  provider.requireRole.mockResolvedValue(admin);
  const request = await db.deliveryRequest.create({ data: {
    userId: customer.id, pickupAddress: 'Pickup', dropoffAddress: 'Destination', serviceType: 'FOOD',
    deliveryFeeCents: 1200, status: 'DELIVERED',
  } });
  const approval = await db.orderConfirmation.create({ data: {
    userId: customer.id, deliveryRequestId: request.id, disputeStatus: 'OPEN', itemsSnapshot: [], totalSnapshot: '12',
  } });
  const context = { params: Promise.resolve({ confirmationId: approval.id }) };
  const decision = await reviewRoute(post({
    resolution: 'APPROVED', refundAmount: '4.25', expectedUpdatedAt: approval.updatedAt.toISOString(),
  }), context);
  expect(decision.status).toBe(200);

  const paymentIntent = 'pi_' + nonce;
  const chargeId = 'ch_' + nonce;
  const metadata = { purpose: 'order_payment', deliveryRequestId: request.id, userId: customer.id };
  await db.paymentTransaction.create({ data: {
    stripeReference: paymentIntent, orderId: request.id, userId: customer.id, amountCents: 1200,
    currency: 'usd', status: 'SUCCEEDED', provider: 'STRIPE', metadata,
  } });
  const intent = {
    id: paymentIntent, livemode: false, status: 'succeeded', currency: 'usd',
    amount_received: 1200, latest_charge: chargeId, metadata,
  };
  provider.intent.mockResolvedValue(intent);
  provider.charge.mockResolvedValue({
    id: chargeId, payment_intent: paymentIntent, livemode: false, currency: 'usd', status: 'succeeded',
    paid: true, captured: true, disputed: false, amount_captured: 1200, amount_refunded: 0,
    payment_method_details: { type: 'card' },
  });
  const refund = {
    id: 're_' + nonce, object: 'refund', status: 'pending', amount: 425, currency: 'usd',
    charge: chargeId, payment_intent: paymentIntent, metadata: { otwDisputeId: approval.id },
  };
  provider.create.mockResolvedValue(refund);
  provider.retrieve.mockResolvedValue(refund);
  const run = (action = 'submit') => refundRoute(post({ action }), context);
  return { confirmationId: approval.id, admin, intent, refund, run };
}

it('submits one bounded refund with a stable key across concurrent admin requests', async () => {
  const { confirmationId, admin, refund, run } = await fixture();
  const outcomes = await Promise.all([run(), run(), run()]);
  expect(outcomes.map(({ status }) => status)).toContain(200);
  expect(provider.create).toHaveBeenCalledExactlyOnceWith({
    charge: refund.charge, amount: 425, reason: 'requested_by_customer', metadata: { otwDisputeId: confirmationId },
  }, { idempotencyKey: `otw_delivery_refund:${confirmationId}` });
  expect(await db.deliveryRefundSubmission.findUnique({ where: { confirmationId } })).toMatchObject({
    requestedById: admin.id, amountCents: 425, livemode: false, stripeRefundId: refund.id,
  });
  expect(await (await run('reconcile')).json()).toEqual({ outcome: 'provider_recorded', providerStatus: 'pending' });
  expect(provider.create).toHaveBeenCalledTimes(1);
});

it('retains the reservation on a lost response and only accepts matching provider reconciliation', async () => {
  const { confirmationId, refund, run } = await fixture();
  provider.create.mockRejectedValueOnce(new Error('Simulated lost response'));
  expect((await run()).status).toBe(202);
  expect(await db.deliveryRefundSubmission.findUnique({ where: { confirmationId } })).toMatchObject({ stripeRefundId: null });

  provider.list.mockResolvedValueOnce({ data: [{ ...refund, amount: 424 }], has_more: false });
  expect((await run('reconcile')).status).toBe(202);
  provider.list.mockResolvedValueOnce({ data: [{ ...refund, status: 'succeeded' }], has_more: false });
  expect(await (await run()).json()).toEqual({ outcome: 'provider_recorded', providerStatus: 'succeeded' });
  expect(provider.create).toHaveBeenCalledTimes(1);
});

it('requires authorization, activation and the correct Stripe mode before provider reads', async () => {
  const { confirmationId, run } = await fixture();
  provider.requireRole.mockRejectedValueOnce(new Error('Forbidden'));
  expect((await run()).status).toBe(403);
  expect(provider.requireRole).toHaveBeenLastCalledWith(['ADMIN']);
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'true');
  vi.stubEnv('OTW_STAGING_STRIPE_REFUNDS', 'false');
  expect((await run()).status).toBe(503);
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'false');
  vi.stubEnv('OTW_STRIPE_DELIVERY_REFUNDS_ACTIVE', 'false');
  expect((await run()).status).toBe(503);
  vi.stubEnv('OTW_STRIPE_DELIVERY_REFUNDS_ACTIVE', 'true');
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_fixture');
  expect((await run()).status).toBe(503);
  expect(provider.intent).not.toHaveBeenCalled();
  expect(provider.create).not.toHaveBeenCalled();
  expect(await db.deliveryRefundSubmission.count({ where: { confirmationId } })).toBe(0);
});

it('blocks mismatched ownership, prior provider refunds, and legacy approvals without audit evidence', async () => {
  const { confirmationId, intent, refund, run } = await fixture();
  provider.intent.mockResolvedValueOnce({ ...intent, metadata: { ...intent.metadata, userId: 'another_owner' } });
  expect((await run()).status).toBe(422);
  provider.list.mockResolvedValueOnce({ data: [refund], has_more: false });
  expect((await run()).status).toBe(409);
  await db.auditLog.deleteMany({ where: { orderConfirmation: { id: confirmationId }, action: 'DISPUTE_RESOLVED' } });
  expect((await run()).status).toBe(409);
  expect(provider.create).not.toHaveBeenCalled();
  expect(await db.deliveryRefundSubmission.count({ where: { confirmationId } })).toBe(0);
});
