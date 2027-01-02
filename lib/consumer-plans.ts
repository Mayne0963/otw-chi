import { DEFAULT_OTW_CONFIG, MAYNE_MILE_CENTS, type OtwConfig, type PlanKey } from './otw-config';
import { formatCents } from './service-quote';

const BENEFITS: Record<PlanKey, string[]> = {
  BASIC: ['Standard scheduling', 'Saved delivery preferences', 'Unused purchased value rolls over', 'Use part of a balance, pay the rest'],
  PLUS: ['Everything in Basic', 'Preferred scheduling requests'],
  PRO: ['Everything in Plus', 'Request your preferred representative', 'Help coordinating recurring errands'],
  ELITE: ['Everything in Pro', 'Household contacts and preferences', 'Personal concierge coordination', 'Coming later: apply for approved pay-on-delivery purchases'],
  BLACK: ['Everything in Elite', 'Highest scheduling priority when available', 'Personalized service planning', 'Coming later: a higher pay-on-delivery limit, if approved'],
};
const CODES = ['BASIC', 'PLUS', 'PRO', 'ELITE', 'BLACK'] as const;

export function consumerPlansFor(config: OtwConfig) {
  return CODES.map(key => {
    const { priceCents, creditsCents } = config.plans[key];
    const mayneMiles = creditsCents / MAYNE_MILE_CENTS;
    return {
      key, code: key.toLowerCase() as Lowercase<PlanKey>, name: 'OTW ' + key, cents: priceCents, mayneMiles, creditsCents,
      price: formatCents(priceCents) + ' / month',
      features: [`${mayneMiles} Mayne Miles a month: ${formatCents(creditsCents)} of OTW service`, ...BENEFITS[key]],
    };
  });
}
/** Names and codes only. Read prices through consumerPlansFor with the active configuration. */
export const consumerPlans = consumerPlansFor(DEFAULT_OTW_CONFIG);

export function consumerPriceIdsFromEnv() {
  return {
    basic: process.env.STRIPE_PRICE_BASIC,
    plus: process.env.STRIPE_PRICE_PLUS,
    pro: process.env.STRIPE_PRICE_PRO,
    elite: process.env.STRIPE_PRICE_ELITE,
    black: process.env.STRIPE_PRICE_BLACK,
  };
}
