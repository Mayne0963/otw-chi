export function stagingMembershipCheckoutAvailable(
  env: Record<string, string | undefined> = process.env,
) {
  const staging = env.OTW_SYNTHETIC_STAGING === 'true';
  return (
    !staging ||
    (env.VERCEL_ENV === 'preview' &&
      env.OTW_STAGING_STRIPE_CHECKOUT === 'true' &&
      Date.parse(env.OTW_STAGING_STRIPE_VALID_UNTIL ?? '') > Date.now() &&
      /^(?:sk_test_|rk_test_|rkcs_test_)/.test(env.STRIPE_SECRET_KEY ?? '') &&
      env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.startsWith('pk_test_') === true)
  );
}

export function isMembershipCheckoutCustomer(
  email: string,
  env: Record<string, string | undefined> = process.env,
) {
  return env.OTW_SYNTHETIC_STAGING !== 'true' || /^qa-[\w-]+@example\.invalid$/i.test(email);
}
