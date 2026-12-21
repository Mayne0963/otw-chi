import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { prepareBusinessMembershipDraft } from '@/lib/business-membership-invoice-draft';
import { db } from './postgres';

const provider = vi.hoisted(() => ({
  customer: vi.fn(), invoice: vi.fn(), retrieve: vi.fn(), line: vi.fn(),
  finalize: vi.fn(), send: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ getPrisma: () => db }));
vi.mock('@/lib/stripe', () => ({
  getStripe: () => ({
    customers: { create: provider.customer },
    invoices: {
      create: provider.invoice, retrieve: provider.retrieve,
      finalizeInvoice: provider.finalize, sendInvoice: provider.send,
    },
    invoiceItems: { create: provider.line },
  }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('OTW_BUSINESS_STRIPE_DRAFTS_ACTIVE', 'true');
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'false');
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fixture');
  vi.stubEnv('VERCEL_ENV', 'preview');
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.$disconnect());

async function fixture(status: 'REVIEWED' | 'PENDING' = 'REVIEWED', planName = 'OTW BUSINESS CORE') {
  const nonce = randomUUID();
  const request = await db.businessMembershipInvoiceRequest.create({ data: {
    status, planName, businessLegalName: 'Fixture Business', employeeCount: 12, industryType: 'OTHER',
    primaryBusinessStreetAddress: 'Synthetic street', primaryBusinessCity: 'Indianapolis',
    primaryBusinessStateProvince: 'IN', primaryBusinessPostalCode: '46201', primaryBusinessCountry: 'United States',
    primaryContactFullName: 'Test Contact', primaryContactEmail: nonce + '@example.invalid',
    primaryContactPhone: '3175550100',
  } });
  const metadata = { purpose: 'business_membership_invoice_request', requestId: request.id, planName, amountCents: '69900' };
  const customerId = 'cus_' + nonce;
  const draft = {
    id: 'in_' + nonce, customer: customerId, livemode: false, status: 'draft', collection_method: 'send_invoice',
    auto_advance: false, currency: 'usd', metadata,
    total: 0, amount_due: 0, amount_paid: 0, lines: { data: [], has_more: false },
  };
  const completed = {
    ...draft, total: 69900, amount_due: 69900,
    lines: { data: [{ amount: 69900, currency: 'usd', metadata }], has_more: false },
  };
  let invoice: typeof draft | typeof completed = draft;
  provider.customer.mockResolvedValue({ id: customerId, livemode: false, metadata });
  provider.invoice.mockResolvedValue(draft);
  provider.retrieve.mockImplementation(async () => invoice);
  provider.line.mockImplementation(async () => { invoice = completed; });
  const load = () => db.businessMembershipInvoiceRequest.findUniqueOrThrow({ where: { id: request.id } });
  return { id: request.id, draft, completed, load };
}

it.each([
  ['US', 'US'], [' us ', 'US'], ['United States', 'US'], ['CA', 'CA'], ['Canada', 'CA'], ['OTHER', undefined],
])('preserves supported country %s on the provider customer', async (input, expected) => {
  const { id } = await fixture();
  await db.businessMembershipInvoiceRequest.update({ where: { id }, data: { primaryBusinessCountry: input } });
  expect(await prepareBusinessMembershipDraft(id, false)).toBe('ready');
  expect(provider.customer).toHaveBeenCalledWith(expect.objectContaining({ address: expect.objectContaining({ country: expected }) }), expect.anything());
});

it('reserves one reviewed draft despite concurrent starts and excludes unrelated invoice items', async () => {
  const { id, draft, load } = await fixture();
  const results = await Promise.all(Array.from({ length: 3 }, () => prepareBusinessMembershipDraft(id, false)));
  expect(results).toContain('ready');
  expect(provider.customer).toHaveBeenCalledTimes(1);
  expect(provider.invoice).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    auto_advance: false, collection_method: 'send_invoice', pending_invoice_items_behavior: 'exclude',
  }), { idempotencyKey: `otw_business_draft:${id}:invoice` });
  expect(provider.line).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    invoice: draft.id, amount: 69900, currency: 'usd',
  }), { idempotencyKey: `otw_business_draft:${id}:line` });
  expect(await load()).toMatchObject({ status: 'CONVERTED', invoiceWorkflowType: 'STRIPE_DRAFT_READY', stripeInvoiceId: draft.id });
  expect(provider.finalize).not.toHaveBeenCalled();
  expect(provider.send).not.toHaveBeenCalled();
});

it('resumes a linked draft after losing the line response without duplicating the line', async () => {
  const { id, draft, completed, load } = await fixture();
  provider.line.mockRejectedValueOnce(new Error('Lost response after creating invoice item'));
  expect(await prepareBusinessMembershipDraft(id, false)).toBe('review');
  expect(await load()).toMatchObject({ status: 'REVIEWED', invoiceWorkflowType: 'STRIPE_DRAFT_PENDING_TEST', stripeInvoiceId: draft.id });
  provider.retrieve.mockResolvedValue(completed);
  expect(await prepareBusinessMembershipDraft(id, true)).toBe('ready');
  expect(provider.invoice).toHaveBeenCalledTimes(1);
  expect(provider.line).toHaveBeenCalledTimes(1);
});

it('fails closed when inactive, unreviewed, or still at starting pricing', async () => {
  const { id } = await fixture('PENDING');
  expect(await prepareBusinessMembershipDraft(id, false)).toBe('unavailable');
  const starting = await fixture('REVIEWED', 'OTW TRUE');
  expect(await prepareBusinessMembershipDraft(starting.id, false)).toBe('unavailable');
  const reviewed = await fixture();
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'true');
  expect(await prepareBusinessMembershipDraft(reviewed.id, false)).toBe('disabled');
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'false');
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_fixture');
  expect(await prepareBusinessMembershipDraft(reviewed.id, false)).toBe('disabled');
  expect(provider.customer).not.toHaveBeenCalled();
});

it('keeps wrong totals in review and refuses to replay after the safe window', async () => {
  const { id, completed, load } = await fixture();
  provider.retrieve.mockResolvedValue({ ...completed, amount_due: 69899 });
  expect(await prepareBusinessMembershipDraft(id, false)).toBe('review');
  await db.businessMembershipInvoiceRequest.update({
    where: { id }, data: { invoiceStartedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
  });
  expect(await prepareBusinessMembershipDraft(id, true)).toBe('review');
  expect(provider.customer).toHaveBeenCalledTimes(1);
  expect(await load()).toMatchObject({ status: 'REVIEWED', invoiceWorkflowType: 'STRIPE_DRAFT_PENDING_TEST' });
});
