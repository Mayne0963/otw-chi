const stagingBranch = 'otw/customer-acquisition-build-001';
const disabledIntegrations = [
  'RESEND_API_KEY',
  'MAILGUN_API_KEY',
  'SLACK_OTW_REQUESTS_WEBHOOK_URL',
  'SLACK_OTW_INTAKE_WEBHOOK_URL',
  'SLACK_ALERTS_WEBHOOK_URL',
  'SLACK_OTW_WEBHOOK_URL',
  'SLACK_ORDERS_WEBHOOK_URL',
  'ZAPIER_WEBHOOK_URL',
  'ZAPIER_WEBHOOK_URLS',
  'OTW_PARTNER_API_KEY',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
];

function hasHost(value, protocol, host) {
  if (!host) return false;
  try {
    const url = new URL(value);
    return url.protocol === protocol && url.hostname === host;
  } catch {
    return false;
  }
}

export function stagingEnvironmentErrors(env) {
  const isStagingBranch = env.VERCEL_GIT_COMMIT_REF === stagingBranch;
  if (isStagingBranch && env.VERCEL_ENV === 'production') {
    return ['The OTW staging branch can only deploy to Preview. Use the reviewed release branch for production.'];
  }
  const branchPreview = env.VERCEL_ENV === 'preview' && isStagingBranch;
  const synthetic = env.OTW_SYNTHETIC_STAGING === 'true';
  if (env.OTW_STAGING_DELIVERY_BOOKING === 'true' && (!branchPreview || !synthetic)) {
    return ['Synthetic delivery booking is restricted to the designated isolated Preview branch.'];
  }
  if (!branchPreview && !synthetic) return [];

  const errors = [];
  if (env.VERCEL_ENV !== 'preview' || !synthetic) {
    errors.push('The OTW staging deployment requires Preview and OTW_SYNTHETIC_STAGING.');
  }

  for (const key of ['DATABASE_URL', 'DIRECT_URL']) {
    let valid = false;
    try {
      const url = new URL(env[key]);
      const unsafe = ['host', 'hostaddr', 'port', 'dbname', 'service', 'options'];
      valid = hasHost(env[key], 'postgresql:', env.OTW_STAGING_DB_HOST) &&
        Boolean(env.OTW_STAGING_DB_NAME) &&
        decodeURIComponent(url.pathname.slice(1)) === env.OTW_STAGING_DB_NAME &&
        (!url.port || url.port === '5432') &&
        ![...url.searchParams.keys()].some((name) => unsafe.includes(name.toLowerCase()));
    } catch {
      valid = false;
    }
    if (!valid) errors.push(`${key} must point to the designated staging database and name.`);
  }

  for (const key of ['NEON_AUTH_BASE_URL', 'NEXT_PUBLIC_NEON_AUTH_URL', 'VITE_NEON_AUTH_URL']) {
    if (!hasHost(env[key], 'https:', env.OTW_STAGING_AUTH_HOST)) {
      errors.push(`${key} must point to the designated staging Auth host.`);
    }
  }

  if (env.OTW_DELIVERY_OPERATIONS_ACTIVE !== 'false') {
    errors.push('OTW_DELIVERY_OPERATIONS_ACTIVE must be explicitly disabled for staging.');
  }

  if (env.OTW_STAGING_DELIVERY_BOOKING === 'true') {
    let restrictedRole = false;
    try { restrictedRole = new URL(env.DATABASE_URL).username === 'otw_synthetic_runtime'; } catch {}
    if (!restrictedRole || env.OTW_STAGING_DB_NAME !== 'otw_synthetic_staging' ||
        !/^[a-z0-9][a-z0-9.-]*\.vercel\.app$/i.test(env.VERCEL_URL ?? '') ||
        !Number.isFinite(Date.parse(env.OTW_STAGING_DELIVERY_BOOKING_UNTIL ?? '')) ||
        /unconfigured/i.test(env.STRIPE_SECRET_KEY ?? '') || /unconfigured/i.test(env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? '')) {
      errors.push('Synthetic delivery booking requires the restricted synthetic database role, Preview hostname, configured test keys and an expiry timestamp.');
    }
  }

  for (const key of ['OTW_PASSENGER_OPERATIONS_ACTIVE', 'OTW_ROADSIDE_OPERATIONS_ACTIVE', 'OTW_STRIPE_DRIVER_PAYOUTS_ACTIVE']) {
    if (env[key] === 'true') errors.push(`${key} must be disabled in hosted staging.`);
  }

  if (env.OTW_STRIPE_DELIVERY_REFUNDS_ACTIVE === 'true' &&
      (env.OTW_STAGING_STRIPE_REFUNDS !== 'true' ||
        !Number.isFinite(Date.parse(env.OTW_STAGING_STRIPE_VALID_UNTIL ?? '')) ||
        env.STRIPE_SECRET_KEY?.includes('unconfigured'))) {
    errors.push('Staging card refunds require OTW_STAGING_STRIPE_REFUNDS, sandbox credentials and an expiry timestamp.');
  }

  if (env.OTW_BUSINESS_STRIPE_DRAFTS_ACTIVE === 'true' &&
      (env.OTW_STAGING_BUSINESS_STRIPE_DRAFTS !== 'true' ||
        !Number.isFinite(Date.parse(env.OTW_STAGING_STRIPE_VALID_UNTIL ?? '')) ||
        env.STRIPE_SECRET_KEY?.includes('unconfigured'))) {
    errors.push('Staging invoice drafts require OTW_STAGING_BUSINESS_STRIPE_DRAFTS, sandbox credentials and an expiry timestamp.');
  }

  if (env.OTW_BUSINESS_AGREEMENTS_ACTIVE === 'true' && env.OTW_STAGING_BUSINESS_AGREEMENTS !== 'true') {
    errors.push('Hosted agreement testing requires OTW_STAGING_BUSINESS_AGREEMENTS.');
  }

  if (env.OTW_BUSINESS_INVOICE_DELIVERY_ACTIVE === 'true' &&
      (env.OTW_STAGING_BUSINESS_INVOICE_DELIVERY !== 'true' ||
        !Number.isFinite(Date.parse(env.OTW_STAGING_STRIPE_VALID_UNTIL ?? '')) ||
        env.STRIPE_SECRET_KEY?.includes('unconfigured'))) {
    errors.push('Staging invoice delivery requires OTW_STAGING_BUSINESS_INVOICE_DELIVERY, sandbox credentials and an expiry timestamp.');
  }

  const allowMembershipTests = env.OTW_STAGING_STRIPE_CHECKOUT === 'true';
  if (env.OTW_MEMBERSHIP_SALES_ACTIVE !== String(allowMembershipTests)) {
    errors.push('OTW_MEMBERSHIP_SALES_ACTIVE must match OTW_STAGING_STRIPE_CHECKOUT in staging.');
  }

  if (
    !/^(?:sk_test_|rk_test_|rkcs_test_)/.test(env.STRIPE_SECRET_KEY ?? '') ||
    !env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.startsWith('pk_test_')
  ) {
    errors.push('Staging Stripe keys must use test-mode prefixes.');
  }

  if (allowMembershipTests) {
    if (!Number.isFinite(Date.parse(env.OTW_STAGING_STRIPE_VALID_UNTIL ?? ''))) {
      errors.push('Staging checkout requires a sandbox expiry timestamp.');
    }

    const priceNames = ['BASIC', 'PLUS', 'PRO', 'ELITE', 'BLACK'];
    const prices = priceNames.map((name) => env[`STRIPE_PRICE_${name}`] ?? '');
    if (
      prices.some((id) => !/^price_[A-Za-z0-9]+$/.test(id)) ||
      new Set(prices).size !== prices.length
    ) {
      errors.push('Staging checkout requires five distinct Stripe sandbox price IDs.');
    }
    if (
      env.STRIPE_SECRET_KEY?.includes('unconfigured') ||
      env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.includes('unconfigured')
    ) {
      errors.push('Staging checkout requires functioning Stripe sandbox keys.');
    }
  }

  for (const key of disabledIntegrations) {
    if (env[key]?.trim()) errors.push(`${key} must be empty for this staging configuration.`);
  }

  return errors;
}

export function stagingDeliveryBookingAvailable(env, now = Date.now()) {
  const remaining = Date.parse(env.OTW_STAGING_DELIVERY_BOOKING_UNTIL ?? '') - now;
  return env.OTW_STAGING_DELIVERY_BOOKING === 'true' &&
    env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === stagingBranch &&
    env.OTW_SYNTHETIC_STAGING === 'true' && env.OTW_DELIVERY_OPERATIONS_ACTIVE === 'false' &&
    remaining > 0 && remaining <= 2 * 60 * 60 * 1000 && stagingEnvironmentErrors(env).length === 0;
}
