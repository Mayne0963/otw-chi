import { expect, it } from 'vitest';
import { switchConflicts } from '../scripts/validate-env.js';

it('blocks unsafe switch combinations without printing values', () => {
  expect(switchConflicts({})).toEqual([]);
  const live = 'sk_live_do_not_print';
  const errors = switchConflicts({ OTW_EXTEND_ACTIVE: 'true', OTW_CREDIT_EXPIRATION_ACTIVE: 'true', OTW_ROUTE_INVOICING: 'sandbox', VERCEL_ENV: 'preview', STRIPE_SECRET_KEY: live });
  expect(errors).toHaveLength(5);
  expect(errors.join()).not.toContain(live);
  expect(switchConflicts({ OTW_ROUTE_INVOICING: 'live' })).toHaveLength(1);
  expect(switchConflicts({ OTW_EXTEND_ACTIVE: 'true', OTW_EXTEND_CLEARED: 'true', OTW_OWNER_EMAILS: 'a@b.c', VERCEL_ENV: 'production', STRIPE_SECRET_KEY: live })).toEqual([]);
});
