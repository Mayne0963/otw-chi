import { expect, it } from 'vitest';
import {
  isMembershipCheckoutCustomer,
  stagingMembershipCheckoutAvailable,
} from './staging-membership';

const preview = {
  OTW_SYNTHETIC_STAGING: 'true',
  VERCEL_ENV: 'preview',
  OTW_STAGING_STRIPE_CHECKOUT: 'true',
  OTW_STAGING_STRIPE_VALID_UNTIL: new Date(Date.now() + 60_000).toISOString(),
  STRIPE_SECRET_KEY: 'rkcs_test_synthetic',
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_synthetic',
};

it('allows only restricted test credentials in the synthetic preview', () => {
  expect(stagingMembershipCheckoutAvailable(preview)).toBe(true);
  expect(
    stagingMembershipCheckoutAvailable({ ...preview, OTW_STAGING_STRIPE_VALID_UNTIL: undefined }),
  ).toBe(false);
  expect(
    stagingMembershipCheckoutAvailable({
      ...preview,
      OTW_STAGING_STRIPE_VALID_UNTIL: '2000-01-01T00:00:00Z',
    }),
  ).toBe(false);
  expect(stagingMembershipCheckoutAvailable({ ...preview, VERCEL_ENV: 'production' })).toBe(false);
  expect(
    stagingMembershipCheckoutAvailable({ ...preview, STRIPE_SECRET_KEY: 'sk_live_fixture' }),
  ).toBe(false);
  expect(
    stagingMembershipCheckoutAvailable({ ...preview, OTW_STAGING_STRIPE_CHECKOUT: 'false' }),
  ).toBe(false);
});

it('rejects real email addresses on sandbox checkout and preserves ordinary account validation', () => {
  expect(isMembershipCheckoutCustomer('qa-fixture@example.invalid', preview)).toBe(true);
  expect(isMembershipCheckoutCustomer('qa-fixture@example.org', preview)).toBe(false);
  expect(isMembershipCheckoutCustomer('customer@example.org', {})).toBe(true);
});
