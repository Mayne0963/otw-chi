import { consumerPlans, consumerPriceIdsFromEnv } from '@/lib/consumer-plans';
import { getPrisma } from '@/lib/db';
import { getStripe } from '@/lib/stripe';

export async function resolveCheckoutPlan(input: { plan?: string; planId?: string; priceId?: string }) {
  if (!input.plan && !input.planId && !input.priceId) return null;
  const records = await getPrisma().membershipPlan.findMany({
    select: { id: true, name: true, stripePriceId: true },
  });
  const fallback = consumerPriceIdsFromEnv();
  const catalog = consumerPlans.map(plan => {
    const record = records.find(row => row.name === plan.name);
    return { ...plan, id: record?.id, priceId: record?.stripePriceId ?? fallback[plan.code] };
  });
  const matches = catalog.filter(plan =>
    (!input.plan || plan.code === input.plan) &&
    (!input.planId || plan.id === input.planId) &&
    (!input.priceId || plan.priceId === input.priceId));
  if (matches.length !== 1) return null;
  const [selected] = matches;
  const priceId = selected.priceId;
  if (!priceId || catalog.some(plan => plan !== selected && plan.priceId === priceId) ||
      records.some(row => row.stripePriceId === priceId && row.id !== selected.id)) return null;

  const price = await getStripe().prices.retrieve(priceId).catch((error: unknown) => {
    if (error && typeof error === 'object' && 'type' in error && error.type === 'StripeInvalidRequestError') return null;
    throw error;
  });
  if (!price) return null;
  if (price.id !== priceId || !price.active || price.type !== 'recurring' ||
      price.recurring?.interval !== 'month' || price.recurring.interval_count !== 1 ||
      price.recurring.usage_type !== 'licensed' || price.billing_scheme !== 'per_unit' ||
      price.currency !== 'usd' || price.unit_amount !== selected.cents || price.transform_quantity) return null;
  return { ...selected, priceId };
}

// Payment redirects must not be derived from caller-controlled request headers.
export function billingOrigin() {
  if (process.env.OTW_SYNTHETIC_STAGING === 'true') {
    const host = process.env.VERCEL_URL ?? '';
    if (process.env.VERCEL_ENV !== 'preview' || !/^[a-z0-9][a-z0-9.-]*\.vercel\.app$/i.test(host)) {
      throw new Error('Invalid staging billing origin');
    }
    return new URL('https://' + host).origin;
  }
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (!configured && process.env.NODE_ENV === 'development') return 'http://localhost:3000';
  if (!configured) throw new Error('Missing billing origin');
  const url = new URL(configured);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
    throw new Error('Invalid billing origin');
  }
  return url.origin;
}
