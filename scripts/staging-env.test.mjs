import { expect, it } from 'vitest';
import { stagingEnvironmentErrors } from './staging-env.mjs';

const env = {
  VERCEL_ENV: 'preview',
  VERCEL_GIT_COMMIT_REF: 'otw/customer-acquisition-build-001',
  OTW_SYNTHETIC_STAGING: 'true',
  OTW_STAGING_DB_HOST: 'stage-db.example.invalid',
  OTW_STAGING_DB_NAME: 'otw',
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
  ['VERCEL_ENV', 'production', /can only deploy to Preview/],
  ['DATABASE_URL', 'postgresql://production.example.invalid/otw', /DATABASE_URL/],
  ['DIRECT_URL', 'postgresql://production.example.invalid/otw', /DIRECT_URL/],
  ['NEON_AUTH_BASE_URL', 'https://production.example.invalid', /NEON_AUTH_BASE_URL/],
  ['NEXT_PUBLIC_NEON_AUTH_URL', 'https://production.example.invalid', /NEXT_PUBLIC_NEON_AUTH_URL/],
  ['STRIPE_SECRET_KEY', 'sk_live_fixture', /Stripe keys/],
  ['NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'pk_live_fixture', /Stripe keys/],
  ['OTW_BUSINESS_INVOICE_DELIVERY_ACTIVE', 'true', /OTW_STAGING_BUSINESS_INVOICE_DELIVERY/],
  ['OTW_BUSINESS_AGREEMENTS_ACTIVE', 'true', /OTW_STAGING_BUSINESS_AGREEMENTS/],
  ['OTW_STRIPE_DRIVER_PAYOUTS_ACTIVE', 'true', /OTW_STRIPE_DRIVER_PAYOUTS_ACTIVE/],
  ['OTW_PASSENGER_OPERATIONS_ACTIVE', 'true', /OTW_PASSENGER_OPERATIONS_ACTIVE/],
  ['OTW_ROADSIDE_OPERATIONS_ACTIVE', 'true', /OTW_ROADSIDE_OPERATIONS_ACTIVE/],
  ['OTW_DELIVERY_OPERATIONS_ACTIVE', 'true', /OTW_DELIVERY_OPERATIONS_ACTIVE/],
  ['RESEND_API_KEY', 'inherited-fixture', /RESEND_API_KEY/],
  ['SLACK_OTW_REQUESTS_WEBHOOK_URL', 'inherited-fixture', /SLACK_OTW_REQUESTS_WEBHOOK_URL/],
  ['SLACK_ALERTS_WEBHOOK_URL', 'inherited-fixture', /SLACK_ALERTS_WEBHOOK_URL/],
  ['SLACK_OTW_WEBHOOK_URL', 'inherited-fixture', /SLACK_OTW_WEBHOOK_URL/],
  ['SLACK_ORDERS_WEBHOOK_URL', 'inherited-fixture', /SLACK_ORDERS_WEBHOOK_URL/],
])('rejects an unsafe staging value for %s', (key, value, expected) => {
  expect(stagingEnvironmentErrors({ ...env, [key]: value }).join(' ')).toMatch(expected);
});

it('permits test checkout only with both flags and a distinct sandbox catalog', () => {
  const sandbox = {
    ...env,
    OTW_STAGING_STRIPE_CHECKOUT: 'true',
    OTW_STAGING_STRIPE_VALID_UNTIL: '2026-12-23T00:00:00Z',
    OTW_MEMBERSHIP_SALES_ACTIVE: 'true',
    STRIPE_SECRET_KEY: 'rkcs_test_fixture',
    STRIPE_PRICE_BASIC: 'price_basic1',
    STRIPE_PRICE_PLUS: 'price_plus1',
    STRIPE_PRICE_PRO: 'price_pro1',
    STRIPE_PRICE_ELITE: 'price_elite1',
    STRIPE_PRICE_BLACK: 'price_black1',
  };
  expect(stagingEnvironmentErrors(sandbox)).toEqual([]);
  expect(
    stagingEnvironmentErrors({ ...sandbox, OTW_STAGING_STRIPE_VALID_UNTIL: undefined }),
  ).toEqual([expect.stringContaining('expiry timestamp')]);
  expect(stagingEnvironmentErrors({ ...sandbox, OTW_STAGING_STRIPE_CHECKOUT: 'false' })).toEqual([
    expect.stringContaining('OTW_MEMBERSHIP_SALES_ACTIVE'),
  ]);
  expect(
    stagingEnvironmentErrors({ ...sandbox, STRIPE_PRICE_PLUS: sandbox.STRIPE_PRICE_BASIC }),
  ).toEqual([expect.stringContaining('five distinct')]);
});

it('rejects production builds from the staging branch before inspecting credentials', () => {
  expect(stagingEnvironmentErrors({
    VERCEL_ENV: 'production',
    VERCEL_GIT_COMMIT_REF: env.VERCEL_GIT_COMMIT_REF,
  })).toEqual(['The OTW staging branch can only deploy to Preview. Use the reviewed release branch for production.']);
});

it('requires explicit and independent staging controls for card refunds', () => {
  const sandbox = {
    ...env,
    OTW_STRIPE_DELIVERY_REFUNDS_ACTIVE: 'true',
    OTW_STAGING_STRIPE_REFUNDS: 'true',
    OTW_STAGING_STRIPE_VALID_UNTIL: '2099-01-01T00:00:00Z',
  };
  expect(stagingEnvironmentErrors(sandbox)).toEqual([]);
  expect(stagingEnvironmentErrors({ ...sandbox, OTW_STAGING_STRIPE_REFUNDS: 'false' }))
    .toEqual([expect.stringContaining('OTW_STAGING_STRIPE_REFUNDS')]);
  expect(stagingEnvironmentErrors({ ...sandbox, STRIPE_SECRET_KEY: 'sk_test_unconfigured' }))
    .toEqual([expect.stringContaining('sandbox credentials')]);
});

it('requires explicit business invoice draft staging controls', () => {
  const sandbox = {
    ...env,
    OTW_BUSINESS_STRIPE_DRAFTS_ACTIVE: 'true',
    OTW_STAGING_BUSINESS_STRIPE_DRAFTS: 'true',
    OTW_STAGING_STRIPE_VALID_UNTIL: '2099-01-01T00:00:00Z',
  };
  expect(stagingEnvironmentErrors(sandbox)).toEqual([]);
  expect(stagingEnvironmentErrors({ ...sandbox, OTW_STAGING_BUSINESS_STRIPE_DRAFTS: 'false' }))
    .toEqual([expect.stringContaining('OTW_STAGING_BUSINESS_STRIPE_DRAFTS')]);
});

it.each([
  ['DATABASE_URL', 'postgresql://fixture:fixture@stage-db.example.invalid/neondb'],
  ['DIRECT_URL', 'postgresql://fixture:fixture@stage-db.example.invalid/otw?dbname=neondb'],
  ['DIRECT_URL', 'postgresql://fixture:fixture@stage-db.example.invalid:1234/otw'],
  ['OTW_STAGING_DB_NAME', undefined],
])('rejects an unexpected database identity for %s', (key, value) => {
  expect(stagingEnvironmentErrors({ ...env, [key]: value }).join(' ')).toMatch(/designated staging database and name/);
});
