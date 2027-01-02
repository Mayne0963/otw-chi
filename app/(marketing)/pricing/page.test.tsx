import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PricingPage from './page';

const { findPlans } = vi.hoisted(() => ({
  findPlans: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  getPrisma: () => ({
    membershipPlan: { findMany: findPlans },
  }),
}));
vi.mock('@/components/membership/PlanCheckoutButton', () => ({
  default: ({ disabled }: { disabled: boolean }) => <button disabled={disabled}>Membership checkout</button>,
}));
vi.mock('@/components/analytics/OtwLeadCaptureCard', () => ({ default: () => null }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('React', React);
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'false');
  vi.stubEnv('OTW_MEMBERSHIP_SALES_ACTIVE', 'true');
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_example');
  vi.stubEnv('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'pk_test_example');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('renders public prices and disables commerce when the membership table is missing', async () => {
  findPlans.mockRejectedValue(Object.assign(new Error('Table does not exist'), { code: 'P2021' }));
  const html = renderToStaticMarkup(await PricingPage());
  expect(html).toContain('OTW BASIC');
  expect(html).toContain('Starting at $20');
  expect(html).toContain('Online membership checkout is temporarily unavailable');
  expect(html).toContain('<button disabled="">Membership checkout</button>');
  expect(html).toContain('$2,600 / month');
  expect(html).not.toContain('$699 / month</p>');
  expect(html).not.toContain('BUSINESS CORE');
});

it('offers checkout only when a plan has a price, and advertises the prices it charges', async () => {
  vi.stubEnv('OTW_PRICE_TABLE_JSON', '{"FOOD":{"perMile":325,"minimum":2250},"STORE":{"minimum":2250}}');
  findPlans.mockResolvedValue([{ id: 'basic', name: 'OTW BASIC', stripePriceId: 'price_basic' }]);
  const html = renderToStaticMarkup(await PricingPage());
  expect(html).toContain('<button>Membership checkout</button>');
  expect(html).toContain('Starting at $22.50');
  expect(html).toContain('$11 + $3.25 a mile, $22.50 minimum');
  expect(html).toContain('35 Mayne Miles a month');
});
