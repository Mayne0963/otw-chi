import { getConsumerPlanDisplayPerks } from '@/lib/membership-perks';

// Planned allowances. Before sales are activated, the database plans and the mileage
// calculation in lib/service-miles.ts must be changed to match them.
export const consumerPlans = ([
  { code: 'basic', name: 'OTW BASIC', cents: 9900, mayneMiles: 35 },
  { code: 'plus', name: 'OTW PLUS', cents: 16900, mayneMiles: 61 },
  { code: 'pro', name: 'OTW PRO', cents: 26900, mayneMiles: 98 },
  { code: 'elite', name: 'OTW ELITE', cents: 42900, mayneMiles: 158 },
  { code: 'black', name: 'OTW BLACK', cents: 69900, mayneMiles: 260 },
] as const).map(plan => ({
  ...plan,
  price: '$' + plan.cents / 100 + ' / month',
  features: [plan.mayneMiles + ' Mayne Miles a month', ...getConsumerPlanDisplayPerks(plan.name)],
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
