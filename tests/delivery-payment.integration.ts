import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './postgres';
import { cancelRequestAction } from '@/app/admin/requests/actions';
import { cancelDeliveryRequest } from '@/lib/delivery-submit';
import { POST as checkout } from '@/app/api/stripe/delivery-checkout/route';
import { POST as verify } from '@/app/api/stripe/delivery-verify/route';
import { POST as intent } from '@/app/api/stripe/create-payment-intent/route';
import { POST as overage } from '@/app/api/stripe/create-overage-payment-intent/route';
import { POST as miles } from '@/app/api/requests/[id]/pay-with-miles/route';
import { POST as legacyStatus } from '@/app/api/app/requests/[id]/status/route';
import { NextRequest } from 'next/server';
import { POST as webhook } from '@/app/api/stripe/webhook/route';
import { enableSyntheticBooking } from './synthetic-booking-env';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  notify: vi.fn(),
  signature: vi.fn(),
  sessions: { create: vi.fn(), retrieve: vi.fn(), expire: vi.fn() },
  customers: { create: vi.fn() },
  paymentIntents: { create: vi.fn(), retrieve: vi.fn(), cancel: vi.fn() },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => { throw new Error(path); },
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: async () => ({ get: mocks.signature }) }));
vi.mock('@/lib/db', async () => {
  const { db } = await import('./postgres');
  return { getPrisma: () => db, prisma: db };
});
vi.mock('@neondatabase/auth/next/server', () => ({ createNeonAuth: () => ({ getSession: mocks.auth }) }));
vi.mock('@/lib/services/zapier', () => ({ sendZapierWebhook: mocks.notify }));
vi.mock('@/lib/stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/stripe')>()),
  getStripe: () => ({
    checkout: { sessions: mocks.sessions },
    customers: mocks.customers,
    paymentIntents: mocks.paymentIntents,
  }),
}));

const post = (body: object) =>
  new Request('http://localhost/test', {
    method: 'POST',
    headers: { origin: 'https://wrong.invalid' },
    body: JSON.stringify(body),
  });
const pay = (id: string, requiredMiles = 12, scope = 'DELIVERY_FEE') =>
  miles(post({ requiredMiles, scope }), { params: Promise.resolve({ id }) });

async function fixture() {
  const neonAuthId = randomUUID();
  const user = await db.user.create({
    data: {
      neonAuthId,
      email: neonAuthId + '@example.invalid',
      serviceMilesWallet: { create: { balanceMiles: 80 } },
    },
  });
  const order = await db.deliveryRequest.create({
    data: {
      userId: user.id,
      pickupAddress: 'Fixture',
      dropoffAddress: 'Destination',
      serviceType: 'FOOD',
      deliveryFeeCents: 2499,
      paymentRequired: true,
      serviceMilesFinal: 12,
      overageBillingMode: 'INSTANT',
    },
  });
  mocks.auth.mockResolvedValue({ data: { user: { id: neonAuthId, email: user.email } } });
  const session = {
    id: 'cs_' + neonAuthId,
    mode: 'payment',
    livemode: false,
    status: 'open',
    payment_status: 'unpaid',
    currency: 'usd',
    amount_total: 2499,
    url: 'https://checkout.invalid/' + neonAuthId,
    payment_intent: 'pi_' + neonAuthId,
    client_reference_id: order.id,
    metadata: {
      deliveryRequestId: order.id,
      deliveryFeeCents: '2499',
      userId: user.id,
      purpose: 'order_payment',
      couponCode: '',
      discountCents: '0',
    },
  };
  mocks.sessions.create.mockResolvedValue(session);
  mocks.sessions.retrieve.mockResolvedValue(session);
  return { order, user, session, body: { deliveryRequestId: order.id } };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.notify.mockResolvedValue(true);
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'true');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://otw.example.invalid');
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await db.$disconnect();
});

describe('request-bound delivery payments', () => {
  it('creates a synthetic checkout on the immutable Preview without enabling commercial delivery', async () => {
    const { body, user, order } = await fixture();
    enableSyntheticBooking();
    const email = 'qa-' + randomUUID() + '@example.invalid';
    await db.user.update({ where: { id: user.id }, data: { email } });
    const response = await checkout(post(body));
    expect(response.status).toBe(200);
    expect(mocks.sessions.create).toHaveBeenCalledWith(expect.objectContaining({
      customer_email: email,
      success_url: 'https://otw-fixture.vercel.app/requests/' + order.id + '?checkout=success&session_id={CHECKOUT_SESSION_ID}',
      cancel_url: 'https://otw-fixture.vercel.app/pay/' + order.id + '?checkout=cancel',
      line_items: [expect.objectContaining({ price_data: expect.objectContaining({ product_data: { name: 'OTW Test Delivery Fee' } }) })],
    }), expect.any(Object));
    vi.stubEnv('OTW_STAGING_DELIVERY_BOOKING_UNTIL', new Date(Date.now() - 1000).toISOString());
    expect((await checkout(post(body))).status).toBe(503);
  });

  it('denies non-synthetic payment actors before provider work while test booking is enabled', async () => {
    const { body, order } = await fixture();
    enableSyntheticBooking();
    for (const handler of [checkout, intent, overage]) expect((await handler(post(body))).status).toBe(403);
    expect((await pay(order.id)).status).toBe(403);
    expect(mocks.sessions.create).not.toHaveBeenCalled();
    expect(mocks.paymentIntents.create).not.toHaveBeenCalled();
    expect(await db.serviceMilesLedger.count({ where: { deliveryRequestId: order.id } })).toBe(0);
  });
  it('rejects disabled sales before provider or session access', async () => {
    vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'false');
    for (const handler of [checkout, intent, overage]) expect((await handler(post({}))).status).toBe(503);
    expect((await pay('fixture')).status).toBe(503);
    expect(mocks.auth).not.toHaveBeenCalled();
  });

  it.each([
    { serviceType: 'RIDE', otwTrueBenefitType: 'COMMUTE_RIDE' },
    { serviceType: 'CONCIERGE', otwTrueBenefitType: 'ROADSIDE_ASSIST' },
  ] as const)('blocks Stripe and miles collection for inactive $otwTrueBenefitType orders', async (program) => {
    vi.stubEnv('OTW_PASSENGER_OPERATIONS_ACTIVE', 'false');
    vi.stubEnv('OTW_ROADSIDE_OPERATIONS_ACTIVE', 'false');
    const { body, order, user } = await fixture();
    await db.deliveryRequest.update({
      where: { id: order.id },
      data: { ...program, overageMiles: 3, overageCents: 600 },
    });
    for (const handler of [checkout, intent, overage]) expect((await handler(post(body))).status).toBe(503);
    for (const scope of ['DELIVERY_FEE', 'OVERAGE']) expect((await pay(order.id, 12, scope)).status).toBe(503);
    expect(mocks.sessions.create).not.toHaveBeenCalled();
    expect(mocks.sessions.retrieve).not.toHaveBeenCalled();
    expect(mocks.paymentIntents.create).not.toHaveBeenCalled();
    expect(mocks.paymentIntents.retrieve).not.toHaveBeenCalled();
    expect(mocks.customers.create).not.toHaveBeenCalled();
    expect(await db.paymentTransaction.count({ where: { orderId: order.id } })).toBe(0);
    expect(await db.serviceMilesLedger.count({ where: { deliveryRequestId: order.id } })).toBe(0);
    expect(await db.serviceMilesWallet.findUnique({ where: { userId: user.id } }))
      .toMatchObject({ balanceMiles: 80 });
  });

  it('rejects browser prices and unrelated accounts before Stripe access', async () => {
    const { body, order, session } = await fixture();
    expect((await intent(post({ amountCents: 1 }))).status).toBe(400);
    expect((await intent(post({ ...body, amountCents: 1 }))).status).toBe(400);
    expect((await checkout(post({ deliveryFeeCents: 1, subtotalCents: 0 }))).status).toBe(400);
    expect((await checkout(post({ ...body, successPath: '//wrong.invalid' }))).status).toBe(400);
    await fixture();
    for (const handler of [checkout, intent, overage]) expect((await handler(post(body))).status).toBe(403);
    expect((await pay(order.id)).status).toBe(403);
    expect((await verify(post({ requestId: order.id, sessionId: session.id }))).status).toBe(404);
    expect(mocks.sessions.retrieve).not.toHaveBeenCalled();
    expect(mocks.sessions.create).not.toHaveBeenCalled();
    expect(mocks.paymentIntents.create).not.toHaveBeenCalled();
  });

  it.each(['OTW_DELIVERY_OPERATIONS_ACTIVE', 'OTW_PASSENGER_OPERATIONS_ACTIVE'])(
    'resumes one checkout and reconciles callback and webhook after disabling %s',
    async (disabledFlag) => {
      const { order, body, session } = await fixture();
      if (disabledFlag === 'OTW_PASSENGER_OPERATIONS_ACTIVE') {
        vi.stubEnv(disabledFlag, 'true');
        await db.deliveryRequest.update({ where: { id: order.id }, data: { serviceType: 'RIDE' } });
      }
      const responses = await Promise.all([checkout(post(body)), checkout(post(body))]);
      for (const response of responses) expect(await response.json()).toEqual({ url: session.url });
      expect(new Set(mocks.sessions.create.mock.calls.map((call) => call[1].idempotencyKey)).size).toBe(1);
      const params = mocks.sessions.create.mock.calls[0][0];
      expect(params.line_items[0].price_data.unit_amount).toBe(2499);
      expect(params.success_url).toMatch(/^https:\/\/otw\.example\.invalid\//);
      const attempts = mocks.sessions.create.mock.calls.length;
      expect((await checkout(post(body))).status).toBe(200);
      expect(mocks.sessions.create).toHaveBeenCalledTimes(attempts);
      expect((await intent(post(body))).status).toBe(409);
      const check = () => verify(post({ requestId: order.id, sessionId: session.id }));
      expect(await (await check()).json()).toEqual({ paid: false });
      const paid = { ...session, status: 'complete', payment_status: 'paid' };
      for (const mismatch of [{ amount_total: 1 }, { currency: 'eur' }, { client_reference_id: 'other' }]) {
        mocks.sessions.retrieve.mockResolvedValueOnce({ ...paid, ...mismatch });
        expect((await check()).status).toBe(409);
      }
      expect(await db.paymentTransaction.count({ where: { orderId: order.id } })).toBe(0);
      vi.stubEnv(disabledFlag, 'false');
      expect((await checkout(post(body))).status).toBe(503);
      mocks.sessions.retrieve.mockResolvedValue(paid);
      expect(await (await check()).json()).toEqual({ paid: true, synced: true, requestId: order.id });
      const event = { id: 'evt_' + randomUUID(), type: 'checkout.session.completed', data: { object: paid } };
      mocks.signature.mockReturnValueOnce(
        Stripe.webhooks.generateTestHeaderString({
          payload: JSON.stringify(event),
          secret: process.env.STRIPE_WEBHOOK_SECRET!,
        }),
      );
      expect((await webhook(post(event))).status).toBe(200);
      expect(mocks.notify).toHaveBeenCalledTimes(1);
      expect(await db.paymentTransaction.findMany({ where: { orderId: order.id } })).toMatchObject([
        { amountCents: 2499, stripeReference: session.payment_intent, metadata: { livemode: false } },
      ]);
    },
  );

  it('redeems one full discount atomically and leaves outstanding overage due', async () => {
    const { order, body } = await fixture();
    await db.deliveryRequest.update({
      where: { id: order.id },
      data: { overageMiles: 2, overageCents: 400 },
    });
    const code = randomUUID().replaceAll('-', '').toUpperCase();
    const promo = await db.promoCode.create({ data: { code, percentOff: 100, maxRedemptions: 1 } });
    const response = await checkout(post({ ...body, couponCode: code }));
    expect(await response.json()).toMatchObject({ free: true, discountCents: 2499 });
    expect(await (await checkout(post(body))).json()).toMatchObject({ alreadyPaid: true });
    expect(await db.promoRedemption.count({ where: { promoCodeId: promo.id } })).toBe(1);
    expect(await db.deliveryRequest.findUnique({ where: { id: order.id } })).toMatchObject({
      deliveryFeePaid: true,
      paymentRequired: true,
    });
    expect(mocks.sessions.create).not.toHaveBeenCalled();
  });

  it('uses a server-priced intent without granting membership or replacing an unknown payment', async () => {
    const { body, user } = await fixture();
    mocks.customers.create.mockResolvedValue({ id: 'cus_fixture' });
    mocks.paymentIntents.create.mockResolvedValue({ id: 'pi_fixture', client_secret: 'local' });
    expect(await (await intent(post(body))).json()).toMatchObject({
      amountCents: 2499,
      clientSecret: 'local',
    });
    expect(mocks.paymentIntents.create.mock.calls[0][0].amount).toBe(2499);
    expect(await db.membershipSubscription.findUnique({ where: { userId: user.id } })).toMatchObject({
      status: 'INACTIVE',
      planId: null,
    });
    mocks.paymentIntents.retrieve.mockRejectedValueOnce(new Error('unavailable'));
    expect((await intent(post(body))).status).toBe(502);
    expect(mocks.paymentIntents.create).toHaveBeenCalledTimes(1);
    expect((await checkout(post(body))).status).toBe(409);
  });

  it('serializes miles payments and keeps retries on the original liability', async () => {
    const { user, order } = await fixture();
    await db.deliveryRequest.update({
      where: { id: order.id },
      data: { overageMiles: 2, overageCents: 400 },
    });
    expect((await pay(order.id, 1)).status).toBe(409);
    const replies = await Promise.all([pay(order.id), pay(order.id), pay(order.id)]);
    expect(replies.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await db.serviceMilesWallet.findUnique({ where: { userId: user.id } })).toMatchObject({
      balanceMiles: 68,
    });
    expect(await db.serviceMilesLedger.count({ where: { deliveryRequestId: order.id } })).toBe(1);
    expect(await db.deliveryRequest.findUnique({ where: { id: order.id } })).toMatchObject({
      deliveryFeePaid: true,
      paymentRequired: true,
    });
    expect((await pay(order.id, 2, 'OVERAGE')).status).toBe(200);
    expect(await db.serviceMilesWallet.findUnique({ where: { userId: user.id } })).toMatchObject({
      balanceMiles: 66,
    });
    expect(await db.serviceMilesLedger.count({ where: { deliveryRequestId: order.id } })).toBe(2);
  });

  it('does not deduct miles until an open checkout is safely expired', async () => {
    const { order, body, session, user } = await fixture();
    expect((await checkout(post(body))).status).toBe(200);
    mocks.sessions.retrieve.mockResolvedValueOnce({ ...session, status: 'complete' });
    expect((await pay(order.id)).status).toBe(409);
    expect(await db.serviceMilesWallet.findUnique({ where: { userId: user.id } })).toMatchObject({
      balanceMiles: 80,
    });
    mocks.sessions.expire.mockResolvedValueOnce({ ...session, status: 'expired' });
    expect((await pay(order.id)).status).toBe(200);
    expect(mocks.sessions.expire).toHaveBeenCalledWith(session.id);
    expect(await db.serviceMilesWallet.findUnique({ where: { userId: user.id } })).toMatchObject({
      balanceMiles: 68,
    });
  });
});

describe('cancellation credits', () => {
  it('does not turn a quote into a refund', async () => {
    const { user, order } = await fixture();
    const result = await cancelDeliveryRequest(order.id, user.id);
    expect(result.refundAmount).toBe(0);
    expect(await db.serviceMilesWallet.findUnique({ where: { userId: user.id } })).toMatchObject({
      balanceMiles: 80,
    });
    expect(await db.serviceMilesLedger.count({ where: { deliveryRequestId: order.id } })).toBe(0);
    expect((await checkout(post({ deliveryRequestId: order.id }))).status).toBe(409);
  });

  it('reverses only actual debits once and retains the existing assignment fee', async () => {
    const { user, order } = await fixture();
    await db.deliveryRequest.update({
      where: { id: order.id },
      data: { status: 'ASSIGNED', overageMiles: 4, overageCents: 800 },
    });
    expect((await pay(order.id)).status).toBe(200);
    expect((await pay(order.id, 4, 'OVERAGE')).status).toBe(200);
    expect(await cancelDeliveryRequest(order.id, user.id)).toMatchObject({ feeAmount: 5, refundAmount: 11 });
    expect(await cancelDeliveryRequest(order.id, user.id)).toMatchObject({
      alreadyCanceled: true,
      refundAmount: 0,
    });
    const entries = await db.serviceMilesLedger.findMany({ where: { deliveryRequestId: order.id } });
    expect(entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(-5);
    expect(await db.serviceMilesWallet.findUnique({ where: { userId: user.id } })).toMatchObject({
      balanceMiles: 75,
    });
  });

  it('refunds recorded miles once when the legacy endpoint cancels an order', async () => {
    const { user, order } = await fixture();
    expect((await pay(order.id)).status).toBe(200);
    const invoke = () => legacyStatus(
      new NextRequest('http://localhost/test', { method: 'POST', body: JSON.stringify({ status: 'CANCELED' }) }),
      { params: Promise.resolve({ id: order.id }) },
    );
    const replies = await Promise.all([invoke(), invoke()]);
    expect(replies.map((r) => r.status)).toEqual([200, 200]);
    expect(await db.serviceMilesLedger.findMany({
      where: { deliveryRequestId: order.id, externalRef: `request:${order.id}:CANCEL_REFUND` },
    })).toMatchObject([{ amount: 12 }]);
    expect(await db.serviceMilesWallet.findUnique({ where: { userId: user.id } })).toMatchObject({ balanceMiles: 80 });
    expect(await db.deliveryRequest.findUnique({ where: { id: order.id } })).toMatchObject({
      status: 'CANCELED', chatEnabled: false, chatClosedAt: expect.any(Date),
    });
    expect(await db.requestMessage.count({ where: { deliveryRequestId: order.id, isSystem: true } })).toBe(1);
  });

  it('admin cancellation returns miles to the owner and attributes the chat closure to the admin', async () => {
    const { user, order } = await fixture();
    expect((await pay(order.id)).status).toBe(200);
    const form = new FormData();
    form.set('id', order.id);
    await expect(cancelRequestAction(form)).rejects.toThrow('Forbidden');

    const adminId = randomUUID();
    const admin = await db.user.create({
      data: { id: adminId, email: adminId + '@example.invalid', neonAuthId: adminId, role: 'ADMIN' },
    });
    mocks.auth.mockResolvedValue({ data: { user: { id: adminId, email: admin.email } } });
    await expect(cancelRequestAction(form)).rejects.toThrow(new RegExp(`^/admin/requests/${order.id}$`));
    expect(await db.serviceMilesWallet.findUnique({ where: { userId: user.id } }))
      .toMatchObject({ balanceMiles: 80 });
    expect(await db.serviceMilesWallet.count({ where: { userId: admin.id } })).toBe(0);
    expect(await db.requestMessage.findMany({ where: { deliveryRequestId: order.id, isSystem: true } }))
      .toMatchObject([{ senderUserId: admin.id, senderRole: 'ADMIN' }]);
  });

  it('refuses cancellation while a payment is processing', async () => {
    const { user, order, session, body } = await fixture();
    expect((await checkout(post(body))).status).toBe(200);
    mocks.sessions.retrieve.mockResolvedValueOnce({ ...session, status: 'complete' });
    await expect(cancelDeliveryRequest(order.id, user.id)).rejects.toThrow('processing');
    mocks.sessions.retrieve.mockResolvedValueOnce({ ...session, status: 'complete' });
    const reply = await legacyStatus(
      new NextRequest('http://localhost/test', { method: 'POST', body: JSON.stringify({ status: 'CANCELED' }) }),
      { params: Promise.resolve({ id: order.id }) },
    );
    expect(reply.status).toBe(409);

    expect(await db.deliveryRequest.findUnique({ where: { id: order.id } })).toMatchObject({
      status: 'REQUESTED',
    });
  });
});

describe('payment method boundaries', () => {
  it.each(['INVOICE', 'CANCELED'])('will not collect a fee on a %s request', async (state) => {
    const { body, order } = await fixture();
    await db.deliveryRequest.update({
      where: { id: order.id },
      data: state === 'CANCELED' ? { status: 'CANCELED' } : { overageBillingMode: 'INVOICE' },
    });
    expect((await checkout(post(body))).status).toBe(409);
    expect((await intent(post(body))).status).toBe(409);
    expect((await pay(order.id)).status).toBe(409);
    expect(mocks.sessions.create).not.toHaveBeenCalled();
    expect(mocks.paymentIntents.create).not.toHaveBeenCalled();
  });

  it('only switches to miles after the matching overage intent is canceled', async () => {
    const { user, order, body } = await fixture();
    await db.deliveryRequest.update({
      where: { id: order.id },
      data: { deliveryFeePaid: true, overageMiles: 2, overageCents: 400, overageStatus: 'PENDING' },
    });
    await db.membershipSubscription.create({
      data: { userId: user.id, stripeCustomerId: 'cus_test', status: 'ACTIVE' },
    });
    const card = {
      id: 'pi_' + order.id,
      client_secret: 'synthetic',
      amount: 400,
      currency: 'usd',
      metadata: { deliveryRequestId: order.id, userId: user.id, purpose: 'overage_payment' },
    };
    mocks.paymentIntents.create.mockResolvedValue(card);
    expect((await overage(post(body))).status).toBe(200);
    mocks.paymentIntents.retrieve.mockResolvedValueOnce({ ...card, status: 'processing' });
    expect((await pay(order.id, 2, 'OVERAGE')).status).toBe(409);
    expect(mocks.paymentIntents.cancel).not.toHaveBeenCalled();
    mocks.paymentIntents.retrieve.mockResolvedValueOnce({ ...card, status: 'requires_payment_method' });
    mocks.paymentIntents.cancel.mockResolvedValueOnce({ ...card, status: 'canceled' });
    expect((await pay(order.id, 2, 'OVERAGE')).status).toBe(200);
    expect(mocks.paymentIntents.cancel).toHaveBeenCalledWith(card.id);
    expect(await (await overage(post(body))).json()).toMatchObject({ alreadyPaid: true });
    expect(await db.serviceMilesWallet.findUnique({ where: { userId: user.id } })).toMatchObject({
      balanceMiles: 78,
    });
  });
});
