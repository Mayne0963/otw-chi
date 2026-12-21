import { afterEach, expect, it, vi } from 'vitest';
import { stagingDeliveryBookingAvailable, stagingEnvironmentErrors } from '../scripts/staging-env.mjs';
import { deliveryBookingAvailable, deliveryBookingAvailableFor, deliveryDispatchActive, deliveryProgramActive } from './delivery-activation';

const now = Date.UTC(2026, 11, 21, 18);
const env = {
  VERCEL_ENV: 'preview', VERCEL_URL: 'otw-fixture.vercel.app', VERCEL_GIT_COMMIT_REF: 'otw/customer-acquisition-build-001',
  OTW_SYNTHETIC_STAGING: 'true', OTW_STAGING_DB_NAME: 'otw_synthetic_staging', OTW_STAGING_DB_HOST: 'stage-db.example.invalid',
  DATABASE_URL: 'postgresql://otw_synthetic_runtime:fixture@stage-db.example.invalid/otw_synthetic_staging',
  DIRECT_URL: 'postgresql://otw_synthetic_runtime:fixture@stage-db.example.invalid/otw_synthetic_staging',
  OTW_STAGING_AUTH_HOST: 'stage-auth.example.invalid', NEON_AUTH_BASE_URL: 'https://stage-auth.example.invalid/otw_staging/auth',
  NEXT_PUBLIC_NEON_AUTH_URL: 'https://stage-auth.example.invalid/otw_staging/auth', VITE_NEON_AUTH_URL: 'https://stage-auth.example.invalid/otw_staging/auth',
  OTW_DELIVERY_OPERATIONS_ACTIVE: 'false', OTW_PASSENGER_OPERATIONS_ACTIVE: 'false', OTW_ROADSIDE_OPERATIONS_ACTIVE: 'false',
  OTW_MEMBERSHIP_SALES_ACTIVE: 'false', STRIPE_SECRET_KEY: 'rkcs_test_fixture', NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_fixture',
  OTW_STAGING_DELIVERY_BOOKING: 'true', OTW_STAGING_DELIVERY_BOOKING_UNTIL: new Date(now + 3600000).toISOString(),
};
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

it('allows a bounded synthetic booking without activating dispatch or restricted services', () => {
  vi.useFakeTimers(); vi.setSystemTime(now);
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  expect(stagingEnvironmentErrors(env)).toEqual([]);
  expect(stagingDeliveryBookingAvailable(env, now)).toBe(true);
  expect(deliveryBookingAvailable()).toBe(true);
  expect(deliveryBookingAvailableFor('qa-customer@example.invalid')).toBe(true);
  expect(deliveryBookingAvailableFor('customer@example.com')).toBe(false);
  expect(deliveryDispatchActive({ serviceType: 'FOOD' })).toBe(false);
  expect(deliveryProgramActive('RIDE')).toBe(false);
  expect(deliveryProgramActive('CONCIERGE', 'ROADSIDE_ASSIST')).toBe(false);
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'true');
  expect(deliveryBookingAvailable()).toBe(false);
  expect(deliveryDispatchActive({ serviceType: 'FOOD' })).toBe(false);
});

it.each([
  ['OTW_STAGING_DELIVERY_BOOKING', 'false'], ['OTW_SYNTHETIC_STAGING', 'false'], ['VERCEL_ENV', 'production'],
  ['VERCEL_GIT_COMMIT_REF', 'main'], ['OTW_DELIVERY_OPERATIONS_ACTIVE', 'true'], ['OTW_PASSENGER_OPERATIONS_ACTIVE', 'true'],
  ['VERCEL_URL', 'ontheeway.com'],
  ['OTW_STAGING_DB_NAME', 'neondb'], ['DATABASE_URL', 'postgresql://owner:fixture@stage-db.example.invalid/otw_synthetic_staging'],
  ['DIRECT_URL', env.DIRECT_URL + '?host=production.invalid'], ['NEON_AUTH_BASE_URL', 'https://wrong.example.invalid/auth'],
  ['STRIPE_SECRET_KEY', 'sk_live_fixture'], ['STRIPE_SECRET_KEY', 'sk_test_unconfigured'], ['NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'pk_live_fixture'],
  ['RESEND_API_KEY', 'fixture'], ['ZAPIER_WEBHOOK_URL', 'https://external.invalid'], ['OTW_STRIPE_DRIVER_PAYOUTS_ACTIVE', 'true'],
  ['OTW_STAGING_DELIVERY_BOOKING_UNTIL', new Date(now).toISOString()], ['OTW_STAGING_DELIVERY_BOOKING_UNTIL', 'invalid'],
  ['OTW_STAGING_DELIVERY_BOOKING_UNTIL', new Date(now + 3 * 3600000).toISOString()],
])('fails closed for unsafe synthetic booking setting %s=%s', (key, value) => {
  expect(stagingDeliveryBookingAvailable({ ...env, [key]: value }, now)).toBe(false);
});

it('expires a previously valid test mode without reopening commercial activation', () => {
  expect(stagingDeliveryBookingAvailable(env, now + 3600000)).toBe(false);
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'false');
  vi.stubEnv('OTW_STAGING_DELIVERY_BOOKING', 'false');
  expect(deliveryBookingAvailable()).toBe(false);
  expect(deliveryBookingAvailableFor('qa-customer@example.invalid')).toBe(false);
});
