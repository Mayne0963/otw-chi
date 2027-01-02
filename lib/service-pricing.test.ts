import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { config } from '@/tests/fixtures/otw-config';
import { DEFAULT_OTW_CONFIG, getOtwConfig, otwConfigSchema } from './otw-config';
import { businessRoutesFor } from './business-routes';
import { consumerPlansFor } from './consumer-plans';
import { calculateDriverPayoutCents, calculatePriceBreakdownCents } from './pricing';
import { estimateDirectCost, evaluatePrice, reviewBusinessRoute, routeOverageRates, targetGoal, validateBusinessRoute, reviewQuote, sustainablePrice, type CreditShare } from './service-economics';
import { fromServiceTime, quoteService, serviceCalendar, toServiceTime, type ServiceQuoteInput } from './service-quote';

const noon = new Date('2027-03-10T17:00:00Z');
const quote = (input: Partial<ServiceQuoteInput>) => quoteService(config, { serviceType: 'FOOD', serviceMiles: 8, serviceAt: noon, ...input });

describe('published prices', () => {
  it.each([[1, 2500], [3, 2500], [5, 3000], [8, 3900], [10, 4500]])('food, %d miles', (serviceMiles, total) => {
    expect(quote({ serviceMiles }).totalCents).toBe(total);
    expect(quote({ serviceMiles, serviceType: 'STORE' }).totalCents).toBe(total);
    expect(calculatePriceBreakdownCents({ miles: serviceMiles, serviceType: 'FOOD' }).totalCents).toBe(total);
  });
  it('fragile, concierge and Rescue', () => {
    expect(quote({ serviceType: 'FRAGILE' }).totalCents).toBe(4100);
    expect(quote({ serviceType: 'CONCIERGE' }).totalCents).toBe(4400);
    expect(quote({ urgency: 'RESCUE' }).totalCents).toBe(7400);
    expect(quote({ urgency: 'PRIORITY' }).totalCents).toBe(4900);
    expect(quote({ urgency: 'EXPRESS' }).totalCents).toBe(5900);
    expect(quote({ serviceType: 'FRAGILE', serviceMiles: 1 }).totalCents).toBe(2600);
    expect(quote({ serviceType: 'CONCIERGE', serviceMiles: 1 }).totalCents).toBe(2900);
  });
  it('rounds to tenths of a mile and lines always add up', () => {
    expect(quote({ serviceMiles: 8.04 }).totalCents).toBe(3900);
    expect(quote({ serviceMiles: 8.05 }).totalCents).toBe(3930);
    for (let miles = 0; miles < 40; miles += 0.37) {
      const q = quote({ serviceMiles: miles, shoppingMinutes: 7, extraStops: 2, urgency: 'PRIORITY' });
      expect(q.lines.reduce((sum, line) => sum + line.cents, 0)).toBe(q.totalCents);
      expect(Number.isInteger(q.totalCents)).toBe(true);
    }
  });
  it('charges extras once and by the stacking rules', () => {
    const extra = (input: Partial<ServiceQuoteInput>) => quote(input).totalCents - 3900;
    expect(extra({ extraStops: 2 })).toBe(2000);
    expect(extra({ waitingMinutes: 10 })).toBe(0);
    expect(extra({ waitingMinutes: 25 })).toBe(1500);
    expect(extra({ shoppingMinutes: 5 })).toBe(2000);
    expect(extra({ shoppingMinutes: 45 })).toBe(4500);
    expect(extra({ returnOrExchange: true })).toBe(1500);
    expect(extra({ specialHandling: true })).toBe(1000);
    expect(quote({ serviceType: 'FRAGILE', specialHandling: true }).totalCents).toBe(4100);
    expect(extra({ serviceAt: new Date('2027-03-11T03:00:00Z') })).toBe(2000);
    expect(extra({ serviceAt: new Date('2027-12-26T03:00:00Z') })).toBe(2500);
  });
  it('dedicated time replaces task charges but never undercuts the trip price', () => {
    expect(quote({ urgency: 'DEDICATED', dedicatedHours: 2, shoppingMinutes: 60, extraStops: 3 }).totalCents).toBe(12000);
    expect(quote({ urgency: 'DEDICATED', serviceMiles: 40 }).totalCents).toBe(13500);
    expect(() => quote({ urgency: 'DEDICATED', dedicatedHours: 0.5 })).toThrow();
  });
  it('knows local hours and holidays', () => {
    expect(serviceCalendar(new Date('2027-11-25T17:00:00Z'))).toEqual({ hour: 12, holiday: true });
    expect(serviceCalendar(new Date('2027-09-06T17:00:00Z')).holiday).toBe(true);
    expect(serviceCalendar(new Date('2027-05-31T17:00:00Z')).holiday).toBe(true);
    expect(serviceCalendar(new Date('2027-07-05T03:30:00Z'))).toEqual({ hour: 23, holiday: true });
  });
  it('reads form times as Fort Wayne time', () => {
    expect(fromServiceTime('2027-01-05T19:30').toISOString()).toBe('2027-01-06T00:30:00.000Z');
    expect(fromServiceTime('2027-07-05T19:30').toISOString()).toBe('2027-07-05T23:30:00.000Z');
    expect(toServiceTime(new Date('2027-07-05T23:30:00Z'))).toBe('2027-07-05T19:30');
    expect(Number.isNaN(fromServiceTime('').getTime())).toBe(true);
  });
  it.each([{ serviceMiles: -1 }, { serviceMiles: NaN }, { serviceMiles: Infinity }, { serviceMiles: 501 }, { extraStops: -1 }, { shoppingMinutes: 1.5 },
    { waitingMinutes: -5 }, { serviceType: 'constructor' as never }, { urgency: 'FREE' as never }, { serviceAt: new Date(NaN) }])('rejects %o', input => {
    expect(() => quote(input)).toThrow();
  });
  it('keeps earlier fee waivers and driver pay rules', () => {
    expect(calculatePriceBreakdownCents({ miles: 8, serviceType: 'FOOD', waiveServiceFee: true }).totalCents).toBe(3700);
    expect(calculateDriverPayoutCents({ basePriceCents: 3500 })).toBe(1750);
  });
});

describe('profit floor', () => {
  const input: ServiceQuoteInput = { serviceType: 'FOOD', serviceMiles: 8, serviceAt: noon };
  // $99 membership after a 3% + $0.30 card fee, issued as $105 of service.
  const basic = (cents: number): CreditShare => ({ cents, collectedCents: 9573, valueCents: 10500 });
  it('adds driving, paid time and unpaid repositioning', () => {
    expect(estimateDirectCost(config, input)).toMatchObject({ drivingMiles: 10, vehicleCents: 400, laborCents: 1334, directCents: 1734 });
  });
  it.each([1, 3, 5, 8, 10, 25])('the floor is exact and %d-mile food meets it on card and credit', serviceMiles => {
    const service = { ...input, serviceMiles };
    const { directCents } = estimateDirectCost(config, service);
    for (const tender of [{ method: 'CARD' as const }, { method: 'CASH' as const }, { method: 'CARD' as const, credits: [basic(10500)] }, { method: 'CARD' as const, credits: [basic(2400)] }]) {
      for (const goal of [{ margin: 0.1, contributionCents: 300 }, targetGoal(config), targetGoal(config, 'RESCUE')]) {
        const price = sustainablePrice(config, directCents, tender, goal);
        const at = evaluatePrice(config, directCents, price, tender, goal);
        expect(at.margin).toBeGreaterThanOrEqual(goal.margin);
        expect(at.contributionCents).toBeGreaterThanOrEqual(300);
        expect(evaluatePrice(config, directCents, price - 1, tender, goal).sustainable).toBe(false);
      }
      const floor = sustainablePrice(config, directCents, tender);
      expect(quoteService(config, service).totalCents).toBeGreaterThanOrEqual(floor);
    }
  });
  it('charges no second card fee on credit and no card fee on cash', () => {
    expect(evaluatePrice(config, 1734, 3500, { method: 'CARD', credits: [basic(10500)] })).toMatchObject({ processingCents: 0, dueCents: 0, revenueCents: 3191 });
    expect(evaluatePrice(config, 1734, 3500, { method: 'CARD', credits: [basic(2400)] })).toMatchObject({ processingCents: 63, dueCents: 1100 });
    expect(evaluatePrice(config, 1734, 3500, { method: 'CASH' }).processingCents).toBe(0);
  });
  it('recommends more when real driving is long, and says why', () => {
    const review = reviewQuote(config, input, 3500, { route: { drivingMiles: 60, drivingMinutes: 110 } });
    expect(review.recommendedCents).toBeGreaterThan(3500);
    expect(review.atRecommended.sustainable).toBe(true);
    expect(review.reasons[0]).toContain('below');
  });
  it('the dollar minimum decides short trips, and Rescue has its own target', () => {
    const short = reviewQuote(config, { ...input, serviceMiles: 0.5 }, 2000);
    expect(evaluatePrice(config, short.cost.directCents, short.floorCents, { method: 'CARD' })).toMatchObject({ contributionCents: 300 });
    expect(reviewQuote(config, { ...input, urgency: 'RESCUE' }, 3500).targetCents).toBeGreaterThan(reviewQuote(config, input, 3500).targetCents);
    expect(reviewQuote(config, input, 100).recommendedCents % 100).toBe(0);
  });
  it('other direct costs raise the floor', () => {
    expect(reviewQuote(config, input, 3500, { otherCents: 1000 }).floorCents).toBeGreaterThan(reviewQuote(config, input, 3500).floorCents);
  });
});

describe('plans and routes', () => {
  it('publishes the approved allowances', () => {
    expect(consumerPlansFor(config).map(p => [p.cents, p.mayneMiles, p.creditsCents])).toEqual([
      [9900, 35, 10500], [16900, 60, 18000], [26900, 95, 28500], [42900, 152, 45600], [69900, 248, 74400]]);
  });
  it('publishes the approved routes', () => {
    const routes = businessRoutesFor(config);
    expect(routes.map(r => r.price)).toEqual(['$520 / month', '$1,560 / month', '$2,600 / month']);
    expect(routes[1].features[1]).toContain('390 Business Mayne Miles');
  });
  it.each(['STARTER', 'REGULAR', 'DAILY'] as const)('%s stays profitable in 4-week, average and 5-week months', key => {
    for (const weeks of [4, 52 / 12, 5]) expect(reviewBusinessRoute(config, key, { weeks }).sustainable).toBe(true);
    expect(reviewBusinessRoute(config, key, { weeks: 5, drivingMilesPerVisit: 90, hoursPerVisit: 4 }).sustainable).toBe(false);
    expect(validateBusinessRoute(config, key, 10).passes).toBe(true);
    expect(validateBusinessRoute(config, key, 80).passes).toBe(false);
  });
});

it('extra route work starts at the listed rate and rises when the floor needs it', () => {
  expect(routeOverageRates(config)).toEqual({ mileCents: 300, stopCents: 1000, hourCents: 6000 });
  const costly = { ...config, costs: { ...config.costs, vehicleCentsPerMile: 300 } };
  expect(routeOverageRates(costly).mileCents).toBeGreaterThan(400);
});

describe('configuration', () => {
  it('the built-in costs are cautious: they never make a trip look more profitable than saved costs', () => {
    const input = { serviceType: 'FOOD' as const, serviceMiles: 8, serviceAt: noon };
    expect(estimateDirectCost(DEFAULT_OTW_CONFIG, input).directCents).toBeGreaterThan(estimateDirectCost(config, input).directCents);
  });
  it('uses the saved version, and the built-in one if the table is missing or the data is bad', async () => {
    const db = (findFirst: () => Promise<unknown>) => ({ otwConfigVersion: { findFirst } }) as never;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const changed = structuredClone(config); changed.services.FOOD.perMile = 325;
    expect(await getOtwConfig(db(async () => ({ version: 4, config: changed })))).toEqual({ version: 4, config: changed });
    expect((await getOtwConfig(db(async () => { throw new Error('missing table'); }))).version).toBe(0);
    const { serviceArea: _later, ...earlier } = changed;
    expect((await getOtwConfig(db(async () => ({ version: 4, config: earlier })))).config.serviceArea).toEqual(config.serviceArea);
    expect((await getOtwConfig(db(async () => ({ version: 5, config: { services: { FOOD: { base: -1 } } } })))).version).toBe(0);
  });
  it('rejects unsafe values', () => {
    for (const change of [(c: typeof config) => { c.services.FOOD.minimum = -1; }, (c: typeof config) => { c.costs.minimumMargin = 0.99; }, (c: typeof config) => { c.costs.targetMargin = 0.05; }, (c: typeof config) => { c.plans.BASIC.creditsCents = 100; }]) {
      const next = structuredClone(config); change(next);
      expect(otwConfigSchema.safeParse(next).success).toBe(false);
    }
  });
});
