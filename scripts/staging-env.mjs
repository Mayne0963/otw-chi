const stagingBranch = 'otw/customer-acquisition-build-001';
const disabledIntegrations = [
  'RESEND_API_KEY',
  'MAILGUN_API_KEY',
  'SLACK_OTW_REQUESTS_WEBHOOK_URL',
  'SLACK_OTW_INTAKE_WEBHOOK_URL',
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
  const branchPreview = env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === stagingBranch;
  const synthetic = env.OTW_SYNTHETIC_STAGING === 'true';
  if (!branchPreview && !synthetic) return [];

  const errors = [];
  if (env.VERCEL_ENV !== 'preview' || !synthetic) {
    errors.push('The OTW staging deployment requires Preview and OTW_SYNTHETIC_STAGING.');
  }

  for (const key of ['DATABASE_URL', 'DIRECT_URL']) {
    if (!hasHost(env[key], 'postgresql:', env.OTW_STAGING_DB_HOST)) {
      errors.push(`${key} must point to the designated staging database.`);
    }
  }

  for (const key of ['NEON_AUTH_BASE_URL', 'NEXT_PUBLIC_NEON_AUTH_URL', 'VITE_NEON_AUTH_URL']) {
    if (!hasHost(env[key], 'https:', env.OTW_STAGING_AUTH_HOST)) {
      errors.push(`${key} must point to the designated staging Auth host.`);
    }
  }

  for (const key of ['OTW_DELIVERY_OPERATIONS_ACTIVE', 'OTW_MEMBERSHIP_SALES_ACTIVE']) {
    if (env[key] !== 'false')
      errors.push(`${key} must be explicitly disabled for this staging configuration.`);
  }

  if (
    !env.STRIPE_SECRET_KEY?.startsWith('sk_test_') ||
    !env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.startsWith('pk_test_')
  ) {
    errors.push('Staging Stripe keys must use test-mode prefixes.');
  }

  for (const key of disabledIntegrations) {
    if (env[key]?.trim()) errors.push(`${key} must be empty for this staging configuration.`);
  }

  return errors;
}
