import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/stripe/webhook/route';
import { acceptBusinessAgreement, publishBusinessAgreement } from '@/lib/business-membership-agreement';
import { db } from './postgres';

const stripe = vi.hoisted(() => ({
  signature: vi.fn(), invoice: vi.fn(), allocations: vi.fn(), intent: vi.fn(), charge: vi.fn(), notify: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ getPrisma: () => db }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: stripe.signature }) }));
vi.mock('@/lib/services/zapier', () => ({ sendZapierWebhook: stripe.notify }));
vi.mock('@/lib/stripe', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/stripe')>(),
  getStripe: () => ({
    invoices: { retrieve: stripe.invoice },
    invoicePayments: { list: stripe.allocations },
    paymentIntents: { retrieve: stripe.intent },
    charges: { retrieve: stripe.charge },
  }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('OTW_BUSINESS_AGREEMENTS_ACTIVE', 'true');
  vi.stubEnv('OTW_STAGING_BUSINESS_AGREEMENTS', 'true');
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'true');
  vi.stubEnv('VERCEL_ENV', 'preview');
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.$disconnect());

function event(type: string, object: object) {
  return { object: 'event', id: 'evt_' + randomUUID(), type, livemode: false, data: { object } };
}

async function deliver(input: ReturnType<typeof event>, signingSecret = process.env.STRIPE_WEBHOOK_SECRET!) {
  const payload = JSON.stringify(input);
  stripe.signature.mockReturnValueOnce(Stripe.webhooks.generateTestHeaderString({ payload, secret: signingSecret }));
  return (await POST(new Request('http://localhost/api/stripe/webhook', { method: 'POST', body: payload }))).status;
}

async function fixture() {
  const nonce = randomUUID();
  const user = await db.user.create({ data: { email: nonce + '@example.invalid', neonAuthId: nonce } });
  const admin = await db.user.create({
    data: { email: 'admin-' + nonce + '@example.invalid', neonAuthId: 'admin-' + nonce, role: 'ADMIN' },
  });
  const invoiceId = 'in_' + nonce;
  const customerId = 'cus_' + nonce;
  const request = await db.businessMembershipInvoiceRequest.create({ data: {
    userId: user.id, planName: 'OTW BUSINESS CORE', status: 'CONVERTED', invoiceWorkflowType: 'STRIPE_DRAFT_READY',
    stripeInvoiceId: invoiceId, businessLegalName: 'Synthetic business', employeeCount: 5, industryType: 'OTHER',
    primaryBusinessStreetAddress: 'Synthetic street', primaryBusinessCity: 'Indianapolis',
    primaryBusinessStateProvince: 'IN', primaryBusinessPostalCode: '46201', primaryBusinessCountry: 'United States',
    primaryContactFullName: 'Contact', primaryContactEmail: user.email, primaryContactPhone: '3175550100',
  } });
  expect(await publishBusinessAgreement(request.id, admin.id, {
    terms: 'Synthetic conditions', termMonths: '1', expiresOn: '2099-01-01',
  })).toBe('published');
  const agreement = await db.businessMembershipAgreement.findFirstOrThrow({ where: { invoiceRequestId: request.id } });
  expect(await acceptBusinessAgreement(request.id, user.id, {
    version: agreement.version, digest: agreement.digest, signerName: 'Test owner', consent: 'on',
  })).toBe('accepted');
  await db.businessMembershipInvoiceDelivery.create({ data: {
    invoiceRequestId: request.id, agreementId: agreement.id, stripeInvoiceId: invoiceId,
    stripeCustomerId: customerId, requestedById: admin.id, livemode: false, releasedAt: new Date(),
  } });

  const invoice = {
    id: invoiceId, customer: customerId, status: 'open', livemode: false, currency: 'usd',
    auto_advance: false, collection_method: 'send_invoice', total: 69900, amount_paid: 20000,
    metadata: { purpose: 'business_membership_invoice_request', requestId: request.id,
      planName: request.planName, amountCents: '69900' },
    lines: { has_more: false, data: [{ amount: 69900, currency: 'usd', metadata: { requestId: request.id } }] },
  };
  const payment = {
    id: 'inpay_' + nonce, invoice: invoiceId, status: 'paid', livemode: false,
    currency: 'usd', amount_paid: 20000, payment: { type: 'payment_intent', payment_intent: 'pi_' + nonce },
    status_transitions: { paid_at: 1797600000 },
  };
  const intent = {
    id: payment.payment.payment_intent, livemode: false, status: 'succeeded', customer: customerId,
    currency: 'usd', amount_received: 20000, latest_charge: 'ch_' + nonce,
  };
  stripe.invoice.mockResolvedValue(invoice);
  stripe.allocations.mockImplementation(() => [payment]);
  stripe.intent.mockResolvedValue(intent);
  const payments = () => db.paymentTransaction.findMany({ where: { businessInvoiceRequestId: request.id } });
  const delivery = () => db.businessMembershipInvoiceDelivery.findUniqueOrThrow({ where: { invoiceRequestId: request.id } });
  return { invoice, payment, intent, payments, delivery, user };
}

it('records partial Stripe-backed payment once and keeps out-of-band value separate', async () => {
  const { invoice, payment, intent, payments, delivery, user } = await fixture();
  const partial = event('invoice_payment.paid', payment);
  expect(await deliver(partial)).toBe(200);
  expect(await delivery()).toMatchObject({ providerPaidCents: 20000, reconciledAt: expect.any(Date) });
  stripe.invoice.mockResolvedValue({ ...invoice, status: 'paid', amount_paid: 69900 });
  stripe.allocations.mockImplementation(() => [payment, {
    ...payment, id: 'inpay_' + randomUUID(), amount_paid: 49900,
    payment: { type: 'payment_record', payment_record: 'pr_external' },
  }]);
  expect(await Promise.all([
    deliver(event('invoice.paid', invoice)), deliver(event('invoice.payment_succeeded', invoice)), deliver(partial),
  ])).toEqual([200, 200, 200]);
  expect(await payments()).toMatchObject([{
    stripeReference: payment.id, userId: user.id, amountCents: 20000,
    createdAt: new Date(payment.status_transitions.paid_at * 1000),
    metadata: { fundingReference: intent.id, chargeId: intent.latest_charge, livemode: false },
  }]);
  expect(await delivery()).toMatchObject({ providerPaidCents: 69900 });
  expect(await db.membershipSubscription.count({ where: { userId: user.id } })).toBe(0);
  expect(stripe.notify).not.toHaveBeenCalled();
});

it('does not count a fully out-of-band paid invoice as collected', async () => {
  const { invoice, payment, payments, delivery } = await fixture();
  stripe.invoice.mockResolvedValue({ ...invoice, status: 'paid', amount_paid: 69900 });
  stripe.allocations.mockImplementation(() => [{
    ...payment, amount_paid: 69900, payment: { type: 'payment_record', payment_record: 'pr_external' },
  }]);
  expect(await deliver(event('invoice.paid', invoice))).toBe(200);
  expect(await payments()).toEqual([]);
  expect(stripe.intent).not.toHaveBeenCalled();
  expect(await delivery()).toMatchObject({ providerPaidCents: 69900, reconciledAt: expect.any(Date) });
});

it('retries a signed event when funding verification fails and excludes unauthorized or wrong-mode events', async () => {
  const { payment, intent, payments } = await fixture();
  const input = event('invoice_payment.paid', payment);
  expect(await deliver(input, 'wrong-secret')).toBe(400);
  expect(await deliver({ ...input, livemode: true })).toBe(400);
  expect(stripe.invoice).not.toHaveBeenCalled();
  stripe.intent.mockResolvedValueOnce({ ...intent, customer: 'cus_other' });
  expect(await deliver(input)).toBe(500);
  expect(await db.stripeWebhookEvent.findUnique({ where: { stripeEventId: input.id } })).toBeNull();
  expect(await payments()).toHaveLength(0);
  expect(await deliver(input)).toBe(200);
  expect(await payments()).toHaveLength(1);
});

it('records a captured legacy charge allocation only for the released invoice', async () => {
  const { invoice, payment, intent, payments } = await fixture();
  const chargeId = 'ch_' + randomUUID();
  stripe.allocations.mockImplementation(() => [{
    ...payment, payment: { type: 'charge', charge: chargeId },
  }]);
  stripe.charge.mockResolvedValue({
    id: chargeId, status: 'succeeded', livemode: false, currency: 'usd', paid: true,
    captured: true, amount_captured: payment.amount_paid, customer: intent.customer,
  });
  expect(await deliver(event('invoice_payment.paid', { invoice: 'in_unknown' }))).toBe(200);
  expect(stripe.invoice).not.toHaveBeenCalled();
  expect(await deliver(event('invoice.paid', invoice))).toBe(200);
  expect(await payments()).toMatchObject([{ metadata: { chargeId, fundingReference: chargeId } }]);
});
