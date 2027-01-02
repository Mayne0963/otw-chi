import { afterEach, expect, it, vi } from 'vitest';
import { getStripe } from './stripe';

afterEach(() => vi.unstubAllEnvs());
it('refuses a live key on previews only', () => {
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_fixture');
  vi.stubEnv('VERCEL_ENV', 'preview');
  expect(() => getStripe()).toThrow('blocked on previews');
  vi.stubEnv('VERCEL_ENV', 'production');
  expect(getStripe()).toBeTruthy();
  vi.stubEnv('VERCEL_ENV', 'preview'); vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fixture');
  expect(getStripe()).toBeTruthy();
});
