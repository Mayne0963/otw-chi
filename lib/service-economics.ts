import 'server-only';
import type { OtwConfig } from './otw-config';
import type { ServiceQuoteInput } from './service-quote';

export type RouteEstimate = { drivingMiles: number; drivingMinutes: number };
/** Money actually kept from each cent of credit: collected after fees, over the service value issued. */
export type CreditShare = { cents: number; collectedCents: number; valueCents: number };
export type Tender = { method: 'CARD' | 'CASH'; credits?: CreditShare[] };

export function estimateDirectCost(config: OtwConfig, input: ServiceQuoteInput, route?: RouteEstimate, otherCents = 0) {
  const c = config.costs;
  const drivingMiles = route?.drivingMiles ?? input.serviceMiles * (1 + c.repositionRate);
  const drivingMinutes = route?.drivingMinutes ?? drivingMiles / c.averageMph * 60;
  const extraWait = Math.max(0, (input.waitingMinutes ?? 0) - config.extras.includedWaitingMinutes);
  const tasks = config.services[input.serviceType].handlingMinutes + (input.extraStops ?? 0) * c.extraStopMinutes +
    (input.shoppingMinutes ?? 0) + extraWait + (input.returnOrExchange ? c.returnMinutes : 0);
  const reserved = input.urgency === 'DEDICATED' ? (input.dedicatedHours ?? 1) * 60 : 0;
  // Reserved hours already contain the driving and tasks, so take the longer, never the sum.
  const minutes = Math.max(reserved, drivingMinutes + tasks);
  if (![drivingMiles, minutes, otherCents].every(n => Number.isFinite(n) && n >= 0)) throw new Error('Invalid cost inputs');
  const vehicleCents = Math.ceil(drivingMiles * c.vehicleCentsPerMile);
  const laborCents = Math.ceil(minutes * c.laborCentsPerHour / 60);
  return {
    drivingMiles: Math.round(drivingMiles * 10) / 10, minutes: Math.ceil(minutes), vehicleCents, laborCents, otherCents,
    directCents: vehicleCents + laborCents + otherCents, routeVerified: Boolean(route),
  };
}

export function evaluatePrice(config: OtwConfig, directCents: number, priceCents: number, tender: Tender) {
  let unpaid = priceCents, creditRevenue = 0, creditsCents = 0;
  for (const share of tender.credits ?? []) {
    const used = Math.min(unpaid, share.cents);
    unpaid -= used; creditsCents += used;
    creditRevenue += share.valueCents > 0 ? used * share.collectedCents / share.valueCents : 0;
  }
  // Card fees on membership payments were taken out of collectedCents, so only the remainder is charged here.
  const processingCents = tender.method === 'CARD' && unpaid > 0
    ? Math.ceil(unpaid * config.costs.processingRate) + config.costs.processingFixedCents : 0;
  const revenueCents = Math.floor(creditRevenue) + unpaid;
  const contributionCents = revenueCents - processingCents - directCents;
  const margin = revenueCents > 0 ? contributionCents / revenueCents : -1;
  return { priceCents, creditsCents, dueCents: unpaid, revenueCents, processingCents, directCents, contributionCents, margin,
    sustainable: margin >= config.costs.minimumMargin };
}

/** Lowest price that meets the contribution target. Each side of the credit balance is checked separately. */
export function sustainablePrice(config: OtwConfig, directCents: number, tender: Tender) {
  const passes = (price: number) => evaluatePrice(config, directCents, price, tender).sustainable;
  const credits = (tender.credits ?? []).reduce((sum, share) => sum + share.cents, 0);
  const search = (low: number, high: number) => {
    if (low > high || !passes(high)) return null;
    while (low < high) { const middle = Math.floor((low + high) / 2); if (passes(middle)) high = middle; else low = middle + 1; }
    return low;
  };
  const price = (credits ? search(1, credits) : null) ?? search(credits + 1, credits + 20_000_000);
  if (price === null) throw new Error('No sustainable price');
  return price;
}

export function reviewQuote(config: OtwConfig, input: ServiceQuoteInput, publishedCents: number, options: {
  route?: RouteEstimate; otherCents?: number; tender?: Tender;
} = {}) {
  const tender = options.tender ?? { method: 'CARD' as const };
  const cost = estimateDirectCost(config, input, options.route, options.otherCents);
  const floorCents = sustainablePrice(config, cost.directCents, tender);
  const published = evaluatePrice(config, cost.directCents, publishedCents, tender);
  const recommendedCents = published.sustainable ? publishedCents : Math.max(publishedCents, floorCents);
  const reasons = [
    published.sustainable ? 'The published price meets the margin target.' : 'The published price is below the margin target.',
    cost.routeVerified ? 'Uses a road route.' : 'Uses the standard allowance for unpaid driving.',
    ...(options.otherCents ? ['Includes other direct costs.'] : []),
  ];
  return { cost, tender: tender.method, publishedCents, floorCents, recommendedCents, atRecommended: evaluatePrice(config, cost.directCents, recommendedCents, tender), reasons };
}

/** Monthly result for a reserved route in a month with the given number of weeks. */
export function reviewBusinessRoute(config: OtwConfig, key: keyof OtwConfig['routes'], options: {
  weeks?: number; drivingMilesPerVisit?: number; hoursPerVisit?: number; card?: boolean;
} = {}) {
  const route = config.routes[key], terms = config.routeTerms, c = config.costs;
  const visits = route.visitsPerWeek * (options.weeks ?? 52 / 12);
  const drivingMiles = options.drivingMilesPerVisit === undefined ? route.milesPerMonth / (route.visitsPerWeek * 52 / 12) * visits : options.drivingMilesPerVisit * visits;
  const hours = visits * (options.hoursPerVisit ?? terms.hoursPerVisit);
  const directCents = Math.ceil(drivingMiles * c.vehicleCentsPerMile) + Math.ceil(hours * c.laborCentsPerHour);
  const processingCents = options.card === false ? 0 : Math.ceil(route.priceCents * c.processingRate) + c.processingFixedCents;
  const contributionCents = route.priceCents - directCents - processingCents;
  const margin = contributionCents / route.priceCents;
  return { visits, drivingMiles, hours, overageMiles: Math.max(0, Math.round(drivingMiles - route.milesPerMonth)),
    directCents, processingCents, contributionCents, margin, sustainable: margin >= c.minimumMargin };
}
