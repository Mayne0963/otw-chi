import { getConsumerPlanDisplayPerks } from '@/lib/membership-perks';

export const consumerPlans = ([
  { code: 'basic', name: 'OTW BASIC', cents: 9900 },
  { code: 'plus', name: 'OTW PLUS', cents: 16900 },
  { code: 'pro', name: 'OTW PRO', cents: 26900 },
  { code: 'elite', name: 'OTW ELITE', cents: 42900 },
  { code: 'black', name: 'OTW BLACK', cents: 69900 },
] as const).map(plan => ({
  ...plan,
  price: '$' + plan.cents / 100 + ' / month',
  features: getConsumerPlanDisplayPerks(plan.name),
}));

export function consumerPriceIdsFromEnv() {
  return {
    basic: process.env.STRIPE_PRICE_BASIC,
    plus: process.env.STRIPE_PRICE_PLUS,
    pro: process.env.STRIPE_PRICE_PRO,
    elite: process.env.STRIPE_PRICE_ELITE,
    black: process.env.STRIPE_PRICE_BLACK,
  };
}
