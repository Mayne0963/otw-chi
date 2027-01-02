import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { Prisma } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './postgres';
import { GET as sync, POST as refresh } from '@/app/api/billing/sync/route';
import { POST } from '@/app/api/stripe/webhook/route';

const { retrieve, notify, signature, session, checkout, customers, subscriptions } = vi.hoisted(() => ({
  customers: vi.fn(),
  subscriptions: vi.fn(),
  session: vi.fn(),
  checkout: vi.fn(),
  retrieve: vi.fn(),
  notify: vi.fn(),
  signature: vi.fn(),
}));
let failPaymentWrite = false;
let paymentWriteConflicts = 0;
const client = db.$extends({
  query: {
    paymentTransaction: {
      async createMany({ args, query }) {
        if (paymentWriteConflicts > 0) {
          paymentWriteConflicts--;
          throw new Prisma.PrismaClientKnownRequestError('Synthetic serialization conflict', {
            code: 'P2034', clientVersion: 'test',
          });
        }
        if (failPaymentWrite) throw new Error('Synthetic database failure');
        return query(args);
      },
    },
  },
});
vi.mock('@neondatabase/auth/next/server', () => ({ createNeonAuth: () => ({ getSession: session }) }));
vi.mock('@/lib/db', () => ({ getPrisma: () => client }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: signature }) }));
vi.mock('@/lib/services/zapier', () => ({ sendZapierWebhook: notify }));
vi.mock('@/lib/stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/stripe')>()),
  getStripe: () => ({
    customers: { list: customers },
    // Refunds here are for deliveries, so their charges have no membership invoice.
    charges: { retrieve: async (id: string) => ({ id, invoice: null }) },
    subscriptions: { retrieve, list: subscriptions },
    checkout: { sessions: { retrieve: checkout } },
  }),
}));

function event(type: string, object: object) {
  return { id: 'evt_' + randomUUID(), type, object: 'event', data: { object } };
}
async function deliver(input: ReturnType<typeof event>, secret = process.env.STRIPE_WEBHOOK_SECRET!) {
  const payload = JSON.stringify(input);
  signature.mockReturnValueOnce(Stripe.webhooks.generateTestHeaderString({ payload, secret }));
  return (await POST(new Request('http://localhost/api/stripe/webhook', { method: 'POST', body: payload })))
    .status;
}
async function fixture() {
  const id = randomUUID();
  const user = await db.user.create({ data: { email: id + '@example.invalid', neonAuthId: id } });
  const plan = await db.membershipPlan.create({
    data: {
      name: 'Fixture ' + id,
      stripePriceId: 'price_' + id,
      monthlyServiceMiles: 60,
      rolloverCapMiles: 10,
    },
  });
  const subscription = {
    id: 'sub_' + id,
    customer: 'cus_' + id,
    status: 'active',
    metadata: { userId: user.id, planName: plan.name },
    items: { data: [{ price: { id: plan.stripePriceId } }] },
  };
  const invoice = {
    id: 'in_' + id,
    subscription: subscription.id,
    customer: subscription.customer,
    amount_paid: 9900,
    currency: 'usd',
    status: 'paid',
  };
  retrieve.mockResolvedValue(subscription);
  return { user, plan, subscription, invoice };
}
beforeEach(() => {
  vi.resetAllMocks();
  failPaymentWrite = false;
  paymentWriteConflicts = 0;
  notify.mockResolvedValue(true);
});
afterAll(async () => {
  await db.$disconnect();
});

describe('Stripe refund evidence', () => {
  function refund(status = 'succeeded') {
    return {
      id: 're_' + randomUUID(),
      object: 'refund',
      amount: 350,
      currency: 'usd',
      charge: 'ch_' + randomUUID(),
      payment_intent: 'pi_' + randomUUID(),
      balance_transaction: status === 'succeeded' ? 'txn_' + randomUUID() : null,
      created: 1797500000,
      status,
    };
  }

  function refundEvent(type: string, object: ReturnType<typeof refund>, offset = 0) {
    return { ...event(type, object), created: object.created + offset, livemode: false };
  }

  it('records each partial refund once despite concurrent deliveries and distinct event IDs', async () => {
    const first = refund();
    const second = {
      ...refund(), amount: 125, charge: first.charge, payment_intent: first.payment_intent,
    };
    const created = refundEvent('refund.created', first);
    const updated = refundEvent('refund.updated', first, 1);
    const results = await Promise.all([
      deliver(created), deliver(created), deliver(updated), deliver(refundEvent('refund.created', second)),
    ]);
    expect(results).toEqual([200, 200, 200, 200]);
    const rows = await db.stripeRefund.findMany({ where: { chargeId: first.charge } });
    expect(rows).toHaveLength(2);
    expect(rows.reduce((sum, row) => sum + row.amountMinor, 0)).toBe(475);
    expect(rows.every(row => row.status === 'succeeded' && row.paymentIntentId === first.payment_intent)).toBe(true);
    expect(rows.find(row => row.stripeRefundId === first.id)?.lastStripeEventId).toBe(updated.id);
  });

  it('keeps failed refunds out of successful evidence regardless of replay order', async () => {
    const pending = refund('pending');
    const succeeded = { ...pending, status: 'succeeded', balance_transaction: 'txn_' + randomUUID() };
    const failed = { ...succeeded, status: 'failed', failure_balance_transaction: 'txn_' + randomUUID() };
    expect(await deliver(refundEvent('refund.created', pending))).toBe(200);
    expect(await deliver(refundEvent('refund.updated', succeeded, 1))).toBe(200);
    expect(await deliver(refundEvent('refund.failed', failed, 1))).toBe(200);
    expect(await deliver(refundEvent('refund.updated', succeeded, 2))).toBe(200);
    expect(await deliver(refundEvent('refund.created', pending))).toBe(200);
    expect(await db.stripeRefund.findFirst({ where: { stripeRefundId: pending.id } })).toMatchObject({
      status: 'failed',
      balanceTransactionId: succeeded.balance_transaction,
      failureBalanceTransactionId: failed.failure_balance_transaction,
    });
  });

  it('isolates account and mode and rolls back conflicting evidence with its event receipt', async () => {
    const data = refund();
    expect(await deliver(refundEvent('refund.created', data))).toBe(200);
    const account = 'acct_' + randomUUID();
    const connected = { ...refundEvent('refund.created', { ...data, currency: 'jpy' }), account };
    const live = { ...refundEvent('refund.created', data), livemode: true };
    expect(await deliver(connected)).toBe(200);
    expect(await deliver(live)).toBe(200);
    const conflict = refundEvent('refund.updated', { ...data, amount: 99 }, 2);
    expect(await deliver(conflict)).toBe(500);
    expect(await db.stripeWebhookEvent.findUnique({ where: { stripeEventId: conflict.id } })).toBeNull();
    const rows = await db.stripeRefund.findMany({ where: { stripeRefundId: data.id } });
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ stripeAccountId: 'platform', livemode: false, currency: 'usd', amountMinor: 350 }),
      expect.objectContaining({ stripeAccountId: account, livemode: false, currency: 'jpy', amountMinor: 350 }),
      expect.objectContaining({ stripeAccountId: 'platform', livemode: true, currency: 'usd', amountMinor: 350 }),
    ]));
  });
});

describe('signed Stripe events on PostgreSQL', () => {
  it('rejects an invalid signature without reads from Stripe or recording the event', async () => {
    const input = event('invoice.payment_succeeded', { subscription: 'sub_invalid' });
    expect(await deliver(input, 'wrong-secret')).toBe(400);
    expect(retrieve).not.toHaveBeenCalled();
    expect(await db.stripeWebhookEvent.count({ where: { stripeEventId: input.id } })).toBe(0);
  });

  it('retries provider failure and rolls back all writes on late DB failure', async () => {
    const { user, invoice } = await fixture();
    const input = event('invoice.payment_succeeded', invoice);
    retrieve.mockRejectedValueOnce(new Error('Provider unavailable'));
    expect(await deliver(input)).toBe(500);
    failPaymentWrite = true;
    expect(await deliver(input)).toBe(500);
    expect(await db.membershipSubscription.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.serviceMilesWallet.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.stripeWebhookEvent.count({ where: { stripeEventId: input.id } })).toBe(0);
    failPaymentWrite = false;
    expect(await deliver(input)).toBe(200);
    expect(await deliver(input)).toBe(200);
    expect(retrieve).toHaveBeenCalledTimes(3);
    expect(await db.stripeWebhookEvent.findUnique({ where: { stripeEventId: input.id } })).toMatchObject({
      processedAt: expect.any(Date),
    });
    expect(await db.paymentTransaction.findMany({ where: { userId: user.id } })).toMatchObject([
      { stripeReference: invoice.id, amountCents: 9900 },
    ]);
    expect(await db.serviceMilesWallet.findUnique({ where: { userId: user.id } })).toMatchObject({
      balanceMiles: 60,
    });
  });

  it('retries bounded serialization conflicts without duplicating payments or miles', async () => {
    const { user, invoice } = await fixture();
    const input = event('invoice.paid', invoice);
    paymentWriteConflicts = 3;
    expect(await deliver(input)).toBe(200);
    expect(paymentWriteConflicts).toBe(0);
    expect(retrieve).toHaveBeenCalledTimes(1);
    expect(await db.stripeWebhookEvent.count({ where: { stripeEventId: input.id } })).toBe(1);
    expect(await db.paymentTransaction.count({ where: { userId: user.id } })).toBe(1);
    expect(await db.serviceMilesWallet.findUnique({ where: { userId: user.id } })).toMatchObject({ balanceMiles: 60 });
  });

  it('reconciles concurrent deliveries, different event IDs, and renewal rollover', async () => {
    const { user, invoice, subscription } = await fixture();
    const input = event('invoice.payment_succeeded', invoice);
    const statuses = await Promise.all([deliver(input), deliver(input), deliver(input)]);
    expect(statuses).toEqual([200, 200, 200]);
    const alternate = event('invoice.paid', {
      ...invoice,
      subscription: undefined,
      parent: { subscription_details: { subscription: subscription.id } },
    });
    expect(await deliver(alternate)).toBe(200);
    expect(await deliver(event('invoice.payment_succeeded', { ...invoice, id: 'in_' + randomUUID() }))).toBe(
      200,
    );
    const wallet = await db.serviceMilesWallet.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(wallet.balanceMiles).toBe(70);
    const ledger = await db.serviceMilesLedger.findMany({ where: { walletId: wallet.id } });
    expect(ledger.filter((entry) => entry.transactionType === 'ADD_MONTHLY')).toHaveLength(2);
    expect(ledger.reduce((n, entry) => n + entry.amount, 0)).toBe(wallet.balanceMiles);
    const payments = await db.paymentTransaction.findMany({ where: { userId: user.id } });
    expect(payments).toHaveLength(2);
    expect(payments.reduce((n, row) => n + row.amountCents, 0)).toBe(19800);
  });

  it('retries a replacement invoice arriving before the old cancellation', async () => {
    const { user, subscription, invoice } = await fixture();
    expect(await deliver(event('customer.subscription.created', subscription))).toBe(200);
    const replacement = { ...subscription, id: 'sub_' + randomUUID() };
    retrieve.mockResolvedValue(replacement);
    const payment = event('invoice.paid', { ...invoice, subscription: replacement.id });
    expect(await deliver(payment)).toBe(500);
    expect(await db.stripeWebhookEvent.count({ where: { stripeEventId: payment.id } })).toBe(0);
    expect(await db.paymentTransaction.count({ where: { userId: user.id } })).toBe(0);
    expect(await deliver(event('customer.subscription.deleted', { ...subscription, status: 'canceled' }))).toBe(200);
    expect(await deliver(payment)).toBe(200);
    expect(await deliver(payment)).toBe(200);
    const where = { userId: user.id };
    expect(await db.membershipSubscription.findUnique({ where })).toMatchObject({
      stripeSubId: replacement.id, status: 'ACTIVE',
    });
    expect(await db.serviceMilesWallet.findUnique({ where })).toMatchObject({ balanceMiles: 60 });
    expect(await db.paymentTransaction.count({ where })).toBe(1);
  });

  it('keeps cancellation terminal and reconciles late collections without displacing a replacement', async () => {
    const { user, subscription, invoice } = await fixture();
    const where = { userId: user.id };
    const canceled = { ...subscription, status: 'canceled', latest_invoice: invoice.id };
    expect(await deliver(event('customer.subscription.deleted', canceled))).toBe(200);
    // A provider read started before cancellation can still return an active snapshot.
    expect(await deliver(event('customer.subscription.updated', subscription))).toBe(200);
    expect(await db.membershipSubscription.findUnique({ where })).toMatchObject({ status: 'CANCELED' });
    const replacement = { ...subscription, id: 'sub_' + randomUUID() };
    retrieve.mockResolvedValue(replacement);
    expect(await deliver(event('customer.subscription.created', replacement))).toBe(200);
    retrieve.mockResolvedValue(canceled);
    expect(await deliver(event('customer.subscription.deleted', canceled))).toBe(200);
    expect(await deliver(event('customer.subscription.created', subscription))).toBe(200);
    expect(await deliver(event('checkout.session.completed', {
      subscription: subscription.id, invoice: invoice.id, customer: subscription.customer, payment_status: 'paid',
    }))).toBe(200);
    for (const type of ['invoice.paid', 'invoice.payment_succeeded']) {
      expect(await deliver(event(type, invoice))).toBe(200);
    }
    expect(await db.membershipSubscription.findUnique({ where })).toMatchObject({
      stripeSubId: replacement.id, status: 'ACTIVE',
    });
    expect(await db.serviceMilesWallet.count({ where })).toBe(0);
    expect(await db.paymentTransaction.findMany({ where })).toMatchObject([
      { stripeReference: invoice.id, amountCents: 9900 },
    ]);
  });

  it('does not grant miles for an unpaid subscription update', async () => {
    const { user, invoice, subscription } = await fixture();
    retrieve.mockResolvedValue({ ...subscription, status: 'past_due' });
    expect(
      await deliver(
        event('customer.subscription.updated', {
          ...subscription,
          latest_invoice: invoice.id,
          status: 'past_due',
        }),
      ),
    ).toBe(200);
    expect(await db.membershipSubscription.findUnique({ where: { userId: user.id } })).toMatchObject({
      status: 'PAST_DUE',
    });
    expect(await db.serviceMilesWallet.count({ where: { userId: user.id } })).toBe(0);
  });

  it('keeps a settled delivery paid on replay, delayed failure and notification outage', async () => {
    const { user } = await fixture();
    const intentId = 'pi_' + randomUUID();
    const order = await db.deliveryRequest.create({
      data: {
        deliveryPaymentIntentId: intentId,
        deliveryFeeCents: 2499,
        userId: user.id,
        pickupAddress: 'Fixture A',
        dropoffAddress: 'Fixture B',
        serviceType: 'FOOD',
        paymentRequired: true,
      },
    });
    const intent = {
      id: intentId,
      amount_received: 2499,
      currency: 'usd',
      metadata: { purpose: 'delivery_fee', deliveryRequestId: order.id, userId: user.id },
    };
    const success = event('payment_intent.succeeded', intent);
    expect(await deliver(event(success.type, { ...intent, amount_received: 100 }))).toBe(500);
    expect(await deliver(event(success.type, { ...intent, id: 'pi_other' }))).toBe(500);
    failPaymentWrite = true;
    expect(await deliver(success)).toBe(500);
    expect(notify).not.toHaveBeenCalled();
    expect(await db.deliveryRequest.findUnique({ where: { id: order.id } })).toMatchObject({
      deliveryFeePaid: false,
    });
    failPaymentWrite = false;
    notify.mockRejectedValueOnce(new Error('Notification unavailable'));
    for (const input of [
      success,
      success,
      event(success.type, intent),
      event('payment_intent.payment_failed', intent),
    ]) {
      expect(await deliver(input)).toBe(200);
    }
    expect(notify).toHaveBeenCalledTimes(1);
    expect(await db.paymentTransaction.count({ where: { orderId: order.id } })).toBe(1);
    expect(await db.deliveryRequest.findUnique({ where: { id: order.id } })).toMatchObject({
      deliveryFeePaid: true,
      paymentRequired: false,
    });
  });
});

describe('membership reconciliation', () => {
  it('ignores email-only claims and stale checkouts, then reconciles checkout and webhook once', async () => {
    const { user, invoice, subscription } = await fixture();
    session.mockResolvedValue({ data: { user: { id: user.neonAuthId, email: user.email } } });
    const paid = {
      mode: 'subscription',
      payment_status: 'paid',
      customer: subscription.customer,
      customer_email: user.email,
      invoice: invoice.id,
      subscription: { ...subscription, latest_invoice: invoice },
      metadata: { userId: user.id },
    };
    const check = async () =>
      (await sync(new Request('http://localhost/api/billing/sync?session_id=cs_test'))).json();
    checkout.mockResolvedValueOnce({ ...paid, metadata: {} });
    expect(await check()).toMatchObject({ active: false, balanceMiles: 0 });
    checkout.mockResolvedValueOnce({ ...paid, invoice: 'in_previous' });
    expect(await check()).toMatchObject({ active: false, balanceMiles: 0 });
    checkout.mockResolvedValueOnce({ ...paid, metadata: { userId: user.id, neonAuthUserId: 'other' } });
    expect(await check()).toMatchObject({ active: false, balanceMiles: 0 });
    checkout.mockResolvedValue(paid);
    expect(await check()).toMatchObject({ active: true, balanceMiles: 60 });
    expect(await deliver(event('invoice.payment_succeeded', invoice))).toBe(200);
    expect(await check()).toMatchObject({ active: true, balanceMiles: 60 });
    expect(await db.paymentTransaction.count({ where: { userId: user.id } })).toBe(1);
    await db.membershipSubscription.update({ where: { userId: user.id }, data: { status: 'CANCELED' } });
    expect(await check()).toMatchObject({ active: false, status: 'CANCELED', balanceMiles: 60 });
    const late = { ...invoice, id: 'in_' + randomUUID() };
    checkout.mockResolvedValueOnce({ ...paid, invoice: late.id, subscription: { ...subscription, latest_invoice: late } });
    expect(await check()).toMatchObject({ active: false, status: 'CANCELED', balanceMiles: 60 });
  });

  it('rejects ambiguous refreshes and a snapshot racing with cancellation', async () => {
    const { user, subscription } = await fixture();
    session.mockResolvedValue({ data: { user: { id: user.neonAuthId } } });
    const where = { userId: user.id };
    const check = () => refresh(new Request('http://localhost/api/billing/sync', { method: 'POST' }));
    expect(await deliver(event('customer.subscription.created', subscription))).toBe(200);
    const other = { ...subscription, id: 'sub_' + randomUUID() };
    subscriptions.mockResolvedValueOnce({ data: [other, subscription] });
    expect((await check()).status).toBe(409);
    subscriptions.mockResolvedValueOnce({ data: [{ ...other, status: 'canceled' }, subscription] });
    expect(await (await check()).json()).toMatchObject({ status: 'ACTIVE' });
    subscriptions.mockImplementationOnce(async () => {
      await db.membershipSubscription.update({ where, data: { status: 'CANCELED' } });
      return { data: [subscription] };
    });
    expect((await check()).status).toBe(409);
    subscriptions.mockResolvedValueOnce({ data: [subscription] });
    expect((await check()).status).toBe(409);
    expect(await db.membershipSubscription.findUnique({ where })).toMatchObject({
      status: 'CANCELED', stripeSubId: subscription.id,
    });
  });

  it('requires a unique metadata match to recover a Stripe customer', async () => {
    const { user, subscription } = await fixture();
    session.mockResolvedValue({ data: { user: { id: user.neonAuthId, email: user.email } } });
    const check = async () =>
      (await refresh(new Request('http://localhost/api/billing/sync', { method: 'POST' }))).json();
    const linked = { id: subscription.customer, metadata: { userId: user.id } };
    customers.mockResolvedValueOnce({ data: [{ ...linked, metadata: {} }] });
    expect(await check()).toMatchObject({ synced: false });
    customers.mockResolvedValueOnce({ data: [linked, { ...linked, id: 'other' }] });
    expect(await check()).toMatchObject({ synced: false });
    expect(subscriptions).not.toHaveBeenCalled();
    customers.mockResolvedValueOnce({ data: [linked] });
    subscriptions.mockResolvedValueOnce({ data: [subscription] });
    expect(await check()).toMatchObject({ synced: true, status: 'ACTIVE' });
    expect(await db.serviceMilesWallet.count({ where: { userId: user.id } })).toBe(0);
  });

  it('settles the matching overage period once and ignores late failures', async () => {
    const { user, invoice } = await fixture();
    const period = await db.overageInvoicePeriod.create({
      data: {
        userId: user.id,
        periodKey: '2026-11',
        stripeInvoiceId: invoice.id,
        totalCents: 1250,
      },
    });
    const paid = {
      ...invoice,
      amount_paid: period.totalCents,
      metadata: { userId: user.id, periodId: period.id, purpose: 'overage_invoice' },
    };
    expect(await deliver(event('invoice.paid', { ...paid, amount_paid: 10 }))).toBe(500);
    expect(await deliver(event('invoice.paid', paid))).toBe(200);
    expect(await deliver(event('invoice.payment_succeeded', paid))).toBe(200);
    expect(await deliver(event('invoice.payment_failed', { ...paid, status: 'open' }))).toBe(200);
    expect(await db.overageInvoicePeriod.findUnique({ where: { id: period.id } })).toMatchObject({
      status: 'PAID',
    });
    expect(await db.paymentTransaction.findMany({ where: { userId: user.id } })).toMatchObject([
      { amountCents: 1250, stripeReference: invoice.id },
    ]);
  });
});
