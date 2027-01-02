import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_OTW_CONFIG } from '@/lib/otw-config';
import HomePage from '../page';
import PricingPage from './page';

const { findPlans, findConfig } = vi.hoisted(() => ({ findPlans: vi.fn(), findConfig: vi.fn() }));
vi.mock('@/lib/db', () => ({ getPrisma: () => ({ membershipPlan: { findMany: findPlans }, otwConfigVersion: { findFirst: findConfig } }) }));
vi.mock('@/components/membership/PlanCheckoutButton', () => ({ default: () => <button>Membership checkout</button> }));
vi.mock('@/components/analytics/OtwLeadCaptureCard', () => ({
  default: ({ title, waitlistPlans, routes, defaultChoice }: { title: string; waitlistPlans?: Array<{ label: string }>; routes?: Array<{ label: string }>; defaultChoice?: string }) =>
    <div>{title} {[...waitlistPlans ?? [], ...routes ?? []].map(choice => choice.label).join('|')} chosen:{defaultChoice}</div>,
}));
vi.mock('@/components/estimate/EstimateCalculator', () => ({ default: () => null }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('React', React);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const [key, value] of Object.entries({
    OTW_SYNTHETIC_STAGING: 'false', OTW_MEMBERSHIP_SALES_ACTIVE: 'true', OTW_MAYNE_CREDITS_ACTIVE: 'true', STRIPE_SECRET_KEY: 'sk_test_example', NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_example',
  })) vi.stubEnv(key, value);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const page = async (search = {}) => renderToStaticMarkup(await PricingPage({ searchParams: Promise.resolve(search) })).replaceAll('<!-- -->', '');

it('shows every approved price, and a waitlist instead of checkout when the database is unavailable', async () => {
  findConfig.mockRejectedValue(new Error('missing table'));
  findPlans.mockRejectedValue(new Error('missing table'));
  const html = await page({ plan: 'plus' });
  for (const price of ['$15 + $3 a mile', 'From $25', '8 miles: $39', '$20 + $3 a mile', 'From $30', '8 miles: $44', '$23 + $3 a mile', 'From $33', '8 miles: $47', '+$35', '$60 an hour', '$520 / month', '$1,560 / month', '$2,600 / month',
    '35 Mayne Miles a month: $105', '60 Mayne Miles a month: $180', '95 Mayne Miles a month: $285', '152 Mayne Miles a month: $456', '248 Mayne Miles a month: $744']) expect(html).toContain(price);
  expect(html).toContain('Join the membership waitlist');
  expect(html).toContain('chosen:PLUS');
  expect(html).not.toMatch(/Membership checkout|Coming soon|temporarily unavailable|9\.99|BUSINESS CORE|margin/i);
});

it('opens checkout only for a plan with a price, with both sales switches on', async () => {
  findConfig.mockResolvedValue(null);
  findPlans.mockResolvedValue([{ id: 'basic', name: 'OTW BASIC', stripePriceId: 'price_basic' }]);
  expect((await page()).match(/Membership checkout/g)).toHaveLength(1);
  vi.stubEnv('OTW_MAYNE_CREDITS_ACTIVE', 'false');
  expect(await page()).not.toContain('Membership checkout');
});

it('home and pricing both follow a saved price change', async () => {
  const config = structuredClone(DEFAULT_OTW_CONFIG);
  config.services.FOOD = { ...config.services.FOOD, perMile: 325, minimum: 2750 };
  findConfig.mockResolvedValue({ version: 3, config });
  findPlans.mockResolvedValue([]);
  const home = renderToStaticMarkup(await HomePage()).replaceAll('<!-- -->', '');
  for (const html of [home, await page()]) {
    expect(html).toContain('From $27.50');
    expect(html).toContain('$15 + $3.25 a mile');
    expect(html).toContain('8 miles: $41');
  }
  for (const text of ['Consider it', 'handled.', 'For the busy. The impatient. The unexpected.', 'we take ownership of seeing it through', 'call 911', 'Get my estimate', 'I need it handled now', 'Request a business quote']) expect(home).toContain(text);
});
