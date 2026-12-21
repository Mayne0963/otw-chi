import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Page from './page';

const mocks = vi.hoisted(() => ({ user: vi.fn(), active: vi.fn(), requests: vi.fn(), deliveries: vi.fn(), receipts: vi.fn() }));
vi.mock('@/lib/auth/roles', () => ({ getCurrentUser: mocks.user }));
vi.mock('@/lib/business-membership-agreement', () => ({ businessAgreementsActive: () => false, businessAgreementTestMode: () => true }));
vi.mock('@/lib/business-membership-invoice-delivery', () => ({ businessInvoiceDeliveryActive: mocks.active }));
vi.mock('@/app/actions/business-membership-agreement', () => ({ acceptBusinessAgreementAction: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error('REDIRECT ' + url); } }));
vi.mock('@/lib/db', () => ({ getPrisma: () => ({
  businessMembershipInvoiceRequest: { findMany: mocks.requests },
  businessMembershipInvoiceDelivery: { findMany: mocks.deliveries },
  paymentTransaction: { groupBy: mocks.receipts },
}) }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('React', React);
  mocks.user.mockResolvedValue({ id: 'owner', role: 'CUSTOMER' });
  mocks.requests.mockResolvedValue([{ id: 'request', agreements: [{
    id: 'agreement', testMode: true, version: 1, businessLegalName: 'Synthetic business', planName: 'OTW BUSINESS CORE',
    monthlyAmountCents: 69900, termMonths: 1, monthlyLimit: null, terms: 'Synthetic test terms.',
    acceptedAt: new Date('2026-12-21T00:00:00Z'), signerName: 'Synthetic Owner', withdrawnAt: null,
    expiresAt: new Date('2026-12-24T00:00:00Z'),
  }] }]);
  mocks.deliveries.mockResolvedValue([{ agreementId: 'agreement', invoiceRequestId: 'request', providerPaidCents: 0, reconciledAt: null }]);
  mocks.receipts.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllGlobals());

it('retains the agreement while withholding a dead payment link during an invoice hold', async () => {
  mocks.active.mockReturnValue(false);
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('Invoice access is temporarily unavailable.');
  expect(html).not.toContain('/api/membership/business-invoices/request');
  expect(html).toContain('Accepted by');
  expect(html).toContain('Payment reconciliation pending.');
  expect(mocks.requests.mock.calls[0][0].where.userId).toBe('owner');
});

it('presents the protected test invoice route when access is active', async () => {
  mocks.active.mockReturnValue(true);
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('href="/api/membership/business-invoices/request"');
  expect(html).toContain('Open test invoice in Stripe');
  expect(html).not.toContain('Invoice access is temporarily unavailable.');
});

it('redirects anonymous visitors before querying account agreements', async () => {
  mocks.user.mockResolvedValue(null);
  await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow('REDIRECT /sign-in');
  expect(mocks.requests).not.toHaveBeenCalled();
});
