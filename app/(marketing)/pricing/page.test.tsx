import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PricingPage from './page';

const { findPlans, findProfile, getCurrentUser } = vi.hoisted(() => ({
  findPlans: vi.fn(),
  findProfile: vi.fn(),
  getCurrentUser: vi.fn(),
}));

vi.mock('@/lib/auth/roles', () => ({ getCurrentUser }));
vi.mock('@/lib/db', () => ({
  getPrisma: () => ({
    membershipPlan: { findMany: findPlans },
    customerProfile: { findUnique: findProfile },
  }),
}));
vi.mock('@/components/membership/PlanCheckoutButton', () => ({
  default: ({ disabled }: { disabled: boolean }) => <button disabled={disabled}>Membership checkout</button>,
}));
vi.mock('@/components/membership/BusinessMembershipInvoiceRequestDialog', () => ({
  default: () => <button>Request Invoice</button>,
}));
vi.mock('@/components/analytics/OtwLeadCaptureCard', () => ({ default: () => null }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('React', React);
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'false');
  vi.stubEnv('OTW_MEMBERSHIP_SALES_ACTIVE', 'true');
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_example');
  vi.stubEnv('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'pk_test_example');
  getCurrentUser.mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('renders public prices and disables commerce when the membership table is missing', async () => {
  findPlans.mockRejectedValue(Object.assign(new Error('Table does not exist'), { code: 'P2021' }));
  const html = renderToStaticMarkup(await PricingPage());
  expect(html).toContain('OTW BASIC');
  expect(html).toContain('Starting at $9.99');
  expect(html).toContain('Online membership checkout is temporarily unavailable');
  expect(html).toContain('<button disabled="">Membership checkout</button>');
  expect(html).toContain('Invoice requests are temporarily unavailable');
  expect(html).not.toContain('Request Invoice');
});

it('keeps the catalog and purchase actions available if profile prefill fails', async () => {
  getCurrentUser.mockResolvedValue({ id: 'synthetic-user' });
  findProfile.mockRejectedValue(new Error('Profile unavailable'));
  findPlans.mockResolvedValue([{ id: 'basic', name: 'OTW BASIC', stripePriceId: 'price_basic' }]);
  const html = renderToStaticMarkup(await PricingPage());
  expect(html).toContain('<button>Membership checkout</button>');
  expect(html).toContain('Request Invoice');
});
