import { expect, it } from 'vitest';
import { stagingEnvironmentErrors } from './staging-env.mjs';

const env = {
  VERCEL_ENV: 'preview',
  VERCEL_GIT_COMMIT_REF: 'otw/customer-acquisition-build-001',
  OTW_SYNTHETIC_STAGING: 'true',
  OTW_STAGING_DB_HOST: 'stage-db.example.invalid',
  OTW_STAGING_AUTH_HOST: 'stage-auth.example.invalid',
  DATABASE_URL: 'postgresql://fixture:fixture@stage-db.example.invalid/otw',
  DIRECT_URL: 'postgresql://fixture:fixture@stage-db.example.invalid/otw',
  NEON_AUTH_BASE_URL: 'https://stage-auth.example.invalid/otw/auth',
  NEXT_PUBLIC_NEON_AUTH_URL: 'https://stage-auth.example.invalid/otw/auth',
  VITE_NEON_AUTH_URL: 'https://stage-auth.example.invalid/otw/auth',
  OTW_DELIVERY_OPERATIONS_ACTIVE: 'false',
  OTW_MEMBERSHIP_SALES_ACTIVE: 'false',
  STRIPE_SECRET_KEY: 'sk_test_fixture',
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_fixture',
};

it('accepts the isolated staging settings', () => {
  expect(stagingEnvironmentErrors(env)).toEqual([]);
});

it('leaves unrelated deployments on their existing configuration', () => {
  expect(stagingEnvironmentErrors({ VERCEL_ENV: 'production' })).toEqual([]);
  expect(
    stagingEnvironmentErrors({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'other' }),
  ).toEqual([]);
});

it.each([
  ['OTW_SYNTHETIC_STAGING', undefined, /requires Preview/],
  ['VERCEL_ENV', 'production', /requires Preview/],
  ['DATABASE_URL', 'postgresql://production.example.invalid/otw', /DATABASE_URL/],
  ['DIRECT_URL', 'postgresql://production.example.invalid/otw', /DIRECT_URL/],
  ['NEON_AUTH_BASE_URL', 'https://production.example.invalid', /NEON_AUTH_BASE_URL/],
  ['NEXT_PUBLIC_NEON_AUTH_URL', 'https://production.example.invalid', /NEXT_PUBLIC_NEON_AUTH_URL/],
  ['STRIPE_SECRET_KEY', 'sk_live_fixture', /Stripe keys/],
  ['NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'pk_live_fixture', /Stripe keys/],
  ['OTW_DELIVERY_OPERATIONS_ACTIVE', 'true', /OTW_DELIVERY_OPERATIONS_ACTIVE/],
  ['RESEND_API_KEY', 'inherited-fixture', /RESEND_API_KEY/],
  ['SLACK_OTW_REQUESTS_WEBHOOK_URL', 'inherited-fixture', /SLACK_OTW_REQUESTS_WEBHOOK_URL/],
])('rejects an unsafe staging value for %s', (key, value, expected) => {
  expect(stagingEnvironmentErrors({ ...env, [key]: value }).join(' ')).toMatch(expected);
});
