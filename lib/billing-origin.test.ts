import { afterEach, expect, it, vi } from 'vitest';
import { billingOrigin } from './membership-checkout';
vi.mock('@/lib/db', () => ({ getPrisma: vi.fn() }));
vi.mock('@/lib/stripe', () => ({ getStripe: vi.fn() }));
afterEach(() => vi.unstubAllEnvs());

it('keeps synthetic billing on the immutable trusted Preview instead of the configured live origin', () => {
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'true'); vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('VERCEL_URL', 'otw-fixture.vercel.app'); vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://ontheeway.com');
  expect(billingOrigin()).toBe('https://otw-fixture.vercel.app');
});
it.each(['ontheeway.com', 'fixture.vercel.app/elsewhere', 'user@fixture.vercel.app', '', 'fixture.vercel.app:443'])('rejects an unsafe staging billing host %s', host => {
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'true'); vi.stubEnv('VERCEL_ENV', 'preview'); vi.stubEnv('VERCEL_URL', host);
  expect(() => billingOrigin()).toThrow('Invalid staging billing origin');
});
it('does not enable the Preview billing rule in production and preserves ordinary configured billing', () => {
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'true'); vi.stubEnv('VERCEL_ENV', 'production'); vi.stubEnv('VERCEL_URL', 'fixture.vercel.app');
  expect(() => billingOrigin()).toThrow();
  vi.stubEnv('OTW_SYNTHETIC_STAGING', 'false'); vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://ontheeway.com');
  expect(billingOrigin()).toBe('https://ontheeway.com');
});
