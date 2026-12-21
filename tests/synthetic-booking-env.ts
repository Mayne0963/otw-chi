import { vi } from 'vitest';

// Configuration fixtures only. tests/postgres.ts never consumes these URLs.
export function enableSyntheticBooking() {
  const env = {
    VERCEL_ENV: 'preview', VERCEL_URL: 'otw-fixture.vercel.app', VERCEL_GIT_COMMIT_REF: 'otw/customer-acquisition-build-001',
    OTW_SYNTHETIC_STAGING: 'true', OTW_STAGING_DB_NAME: 'otw_synthetic_staging', OTW_STAGING_DB_HOST: 'stage-db.example.invalid',
    DATABASE_URL: 'postgresql://otw_synthetic_runtime:fixture@stage-db.example.invalid/otw_synthetic_staging',
    DIRECT_URL: 'postgresql://otw_synthetic_runtime:fixture@stage-db.example.invalid/otw_synthetic_staging',
    OTW_STAGING_AUTH_HOST: 'stage-auth.example.invalid', NEON_AUTH_BASE_URL: 'https://stage-auth.example.invalid/otw_staging/auth',
    NEXT_PUBLIC_NEON_AUTH_URL: 'https://stage-auth.example.invalid/otw_staging/auth', VITE_NEON_AUTH_URL: 'https://stage-auth.example.invalid/otw_staging/auth',
    OTW_DELIVERY_OPERATIONS_ACTIVE: 'false', OTW_PASSENGER_OPERATIONS_ACTIVE: 'false', OTW_ROADSIDE_OPERATIONS_ACTIVE: 'false',
    OTW_STRIPE_DRIVER_PAYOUTS_ACTIVE: 'false', OTW_MEMBERSHIP_SALES_ACTIVE: 'false', OTW_STAGING_STRIPE_CHECKOUT: 'false',
    STRIPE_SECRET_KEY: 'rkcs_test_fixture', NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_fixture',
    OTW_STAGING_DELIVERY_BOOKING: 'true', OTW_STAGING_DELIVERY_BOOKING_UNTIL: new Date(Date.now() + 3600000).toISOString(),
    RESEND_API_KEY: '', MAILGUN_API_KEY: '', ZAPIER_WEBHOOK_URL: '', ZAPIER_WEBHOOK_URLS: '',
    SLACK_OTW_REQUESTS_WEBHOOK_URL: '', SLACK_OTW_INTAKE_WEBHOOK_URL: '', SLACK_ALERTS_WEBHOOK_URL: '',
    SLACK_OTW_WEBHOOK_URL: '', SLACK_ORDERS_WEBHOOK_URL: '', OTW_PARTNER_API_KEY: '', UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '',
  };
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
}
