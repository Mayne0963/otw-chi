import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET as openInvoice } from '@/app/api/membership/business-invoices/[requestId]/route';
import { releaseBusinessMembershipInvoiceAction as adminRelease } from '@/app/actions/business-membership-invoice-delivery';
import { acceptBusinessAgreement, publishBusinessAgreement } from '@/lib/business-membership-agreement';
import { prepareBusinessMembershipDraft } from '@/lib/business-membership-invoice-draft';
import { releaseBusinessMembershipInvoice } from '@/lib/business-membership-invoice-delivery';
import { db } from './postgres';

const stripe = vi.hoisted(() => ({
  customer: vi.fn(), createCustomer: vi.fn(), createInvoice: vi.fn(), createLine: vi.fn(),
  retrieve: vi.fn(), finalize: vi.fn(), send: vi.fn(),
  getCurrentUser: vi.fn(), requireRole: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ getPrisma: () => db }));
vi.mock('@/lib/auth/roles', () => ({ getCurrentUser: stripe.getCurrentUser, requireRole: stripe.requireRole }));
vi.mock('@/lib/stripe', () => ({
  getStripe: () => ({
    customers: { retrieve: stripe.customer, create: stripe.createCustomer },
    invoiceItems: { create: stripe.createLine },
    invoices: { create: stripe.createInvoice, retrieve: stripe.retrieve, finalizeInvoice: stripe.finalize, sendInvoice: stripe.send },
  }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('OTW_BUSINESS_INVOICE_DELIVERY_ACTIVE', 'true');
  vi.stubEnv('OTW_STAGING_BUSINESS_INVOICE_DELIVERY', 'true');
  vi.stubEnv('OTW_STAGING_STRIPE_VALID_UNTIL', '2099-01-01T00:00:00Z');
  vi.stubEnv('OTW_BUSINESS_STRIPE_DRAFTS_ACTIVE', 'true');
  vi.stubEnv('OTW_STAGING_BUSINESS_STRIPE_DRAFTS', 'true');
  vi.stubEnv('OTW_BUSINESS_AGREEMENTS_ACTIVE', 'true');
  vi.stubEnv('OTW_STAGING_BUSINESS_AGREEMENTS', 'true');
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'true');
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fixture');
  vi.stubEnv('VERCEL_ENV', 'preview');
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.$disconnect());

async function fixture(accept = true) {
  const nonce = randomUUID();
  const owner = await db.user.create({ data: { email: nonce + '@example.invalid', neonAuthId: nonce } });
  const admin = await db.user.create({
    data: { email: 'admin-' + nonce + '@example.invalid', neonAuthId: 'admin-' + nonce, role: 'ADMIN' },
  });
  const request = await db.businessMembershipInvoiceRequest.create({ data: {
    userId: owner.id, planName: 'OTW BUSINESS CORE', status: 'REVIEWED',
    businessLegalName: 'Synthetic business', employeeCount: 5, industryType: 'OTHER',
    primaryBusinessStreetAddress: 'Synthetic street', primaryBusinessCity: 'Indianapolis',
    primaryBusinessStateProvince: 'IN', primaryBusinessPostalCode: '46201', primaryBusinessCountry: 'United States',
    primaryContactFullName: 'Contact', primaryContactEmail: owner.email, primaryContactPhone: '3175550100',
  } });
  const customer = {
    id: 'cus_' + nonce, email: owner.email, livemode: false,
    metadata: { purpose: 'business_membership_invoice_request', requestId: request.id },
  };
  const draft = {
    id: 'in_' + nonce, status: 'draft', livemode: false, auto_advance: false,
    collection_method: 'send_invoice', customer: customer.id, currency: 'usd',
    total: 69900, amount_due: 69900, amount_paid: 0,
    metadata: { ...customer.metadata, planName: request.planName, amountCents: '69900' },
    lines: { has_more: false, data: [{ amount: 69900, currency: 'usd', metadata: { requestId: request.id } }] },
  };
  const released = { ...draft, status: 'open', hosted_invoice_url: 'https://invoice.stripe.com/i/synthetic' };
  const blank = { ...draft, total: 0, amount_due: 0, lines: { has_more: false, data: [] } };
  let invoice: typeof draft | typeof released = blank;
  stripe.retrieve.mockImplementation(async () => invoice);
  stripe.createCustomer.mockResolvedValue(customer);
  stripe.createInvoice.mockResolvedValue(blank);
  stripe.createLine.mockImplementation(async () => { invoice = draft; });
  expect(await prepareBusinessMembershipDraft(request.id, false)).toBe('ready');
  stripe.retrieve.mockClear();
  expect(await publishBusinessAgreement(request.id, admin.id, {
    terms: 'Synthetic terms', termMonths: '1', expiresOn: '2099-01-01',
  })).toBe('published');
  const agreement = await db.businessMembershipAgreement.findFirstOrThrow({ where: { invoiceRequestId: request.id } });
  if (accept) expect(await acceptBusinessAgreement(request.id, owner.id, {
    version: agreement.version, digest: agreement.digest, signerName: 'Test signer', consent: 'on',
  })).toBe('accepted');

  stripe.customer.mockResolvedValue(customer);
  stripe.finalize.mockImplementation(async () => { invoice = released; return released; });
  stripe.getCurrentUser.mockResolvedValue(owner);
  const release = (resume = false) => releaseBusinessMembershipInvoice(request.id, admin.id, resume);
  const open = () => openInvoice(new Request('http://localhost'), { params: Promise.resolve({ requestId: request.id }) });
  const delivery = () => db.businessMembershipInvoiceDelivery.findUnique({ where: { invoiceRequestId: request.id } });
  return { owner, admin, request, draft, released, customer, release, open, delivery };
}

it('finalizes once and only exposes the hosted invoice to the agreement owner', async () => {
  const { owner, admin, draft, released, release, open, delivery } = await fixture();
  expect((await open()).status).toBe(404);
  expect(await Promise.all([release(), release(), release()])).toContain('released');
  expect(stripe.finalize).toHaveBeenCalledExactlyOnceWith(draft.id, { auto_advance: false }, {
    idempotencyKey: `otw_business_invoice_release:${draft.id}`,
  });
  expect(await delivery()).toMatchObject({ releasedAt: expect.any(Date), requestedById: admin.id, livemode: false });
  expect(await db.paymentTransaction.count({ where: { userId: owner.id } })).toBe(0);
  expect(stripe.send).not.toHaveBeenCalled();

  const opened = await open();
  expect(opened.status).toBe(303);
  expect(opened.headers.get('location')).toBe(released.hosted_invoice_url);
  expect(opened.headers.get('cache-control')).toBe('private, no-store');
  stripe.retrieve.mockClear();
  stripe.getCurrentUser.mockResolvedValueOnce(admin);
  expect((await open()).status).toBe(404);
  stripe.getCurrentUser.mockResolvedValueOnce(null);
  expect((await open()).status).toBe(401);
  expect(stripe.retrieve).not.toHaveBeenCalled();
});

it('recovers a lost finalization response from the same invoice without a second write', async () => {
  const { released, release, open, delivery } = await fixture();
  stripe.finalize.mockRejectedValueOnce(new Error('Lost response after finalization'));
  expect(await release()).toBe('review');
  expect(await delivery()).toMatchObject({ releasedAt: null });
  expect((await open()).status).toBe(404);
  stripe.retrieve.mockResolvedValue(released);
  expect(await release()).toBe('review');
  expect(await release(true)).toBe('released');
  expect(stripe.finalize).toHaveBeenCalledTimes(1);
  expect((await open()).status).toBe(303);
});

it('blocks unauthorized and unaccepted release before any Stripe lookup', async () => {
  const { request, release, delivery } = await fixture(false);
  stripe.requireRole.mockRejectedValueOnce(new Error('Forbidden'));
  await expect(adminRelease(request.id, false)).rejects.toThrow('Forbidden');
  expect(stripe.requireRole).toHaveBeenCalledWith(['ADMIN']);
  expect(await release()).toBe('unavailable');
  expect(await delivery()).toBeNull();
  expect(stripe.retrieve).not.toHaveBeenCalled();
});

it('rejects prices, customers, URLs or modes that do not match the approved delivery', async () => {
  const { draft, released, customer, release, open, delivery } = await fixture();
  stripe.retrieve.mockResolvedValueOnce({ ...draft, total: 69899 });
  expect(await release()).toBe('review');
  stripe.customer.mockResolvedValueOnce({ ...customer, email: 'other@example.invalid' });
  expect(await release()).toBe('review');
  vi.stubEnv('OTW_STAGING_BUSINESS_INVOICE_DELIVERY', 'false');
  expect(await release()).toBe('disabled');
  vi.stubEnv('OTW_STAGING_BUSINESS_INVOICE_DELIVERY', 'true');
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_fixture');
  expect(await release()).toBe('disabled');
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fixture');
  expect(await delivery()).toBeNull();
  expect(stripe.finalize).not.toHaveBeenCalled();
  stripe.finalize.mockResolvedValueOnce({ ...released, hosted_invoice_url: 'https://invoice.stripe.com.example.invalid/i/invalid' });
  expect(await release()).toBe('review');
  expect((await open()).status).toBe(404);
});
