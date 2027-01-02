import Stripe from 'stripe';

export function getStripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new Error('Stripe secret not configured');
  }
  // A test copy of the site must never reach real customers' money.
  if (process.env.VERCEL_ENV === 'preview' && /^(sk|rk|rkcs)_live_/.test(key)) {
    throw new Error('Live Stripe access is blocked on previews');
  }
  return new Stripe(key, {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    apiVersion: '2024-12-18.acacia' as any,
    typescript: true,
  });
}

export function constructStripeEvent(payload: string, signature: string, secret: string) {
  if (!secret.trim() || !signature) throw new Error('Webhook verification unavailable');
  return Stripe.webhooks.constructEvent(payload, signature, secret);
}
