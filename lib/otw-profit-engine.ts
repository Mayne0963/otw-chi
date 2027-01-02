import { DEFAULT_OTW_CONFIG, type OtwConfig, type ServiceKey } from './otw-config';
import { reviewQuote } from './service-economics';
import { quoteService, type ServiceQuoteInput } from './service-quote';

export const ROAD_FACTOR = 1.3;
type RoadRoute = { serviceMiles: number; repositionMiles: number; drivingMinutes: number };
const MONTHLY_JOBS: Record<string, number> = { ONCE: 0, WEEKLY: 4.33, MULTIPLE_WEEKLY: 13, DAILY: 22, MONTHLY: 1 };

/** Internal planning figures for a new request. Customers only ever receive the published price. */
export function estimateBookingOpportunity(input: {
  straightLineMiles: number; stops: number; frequency: string; customerType: string; serviceType?: ServiceKey;
  options?: Partial<ServiceQuoteInput>; config?: OtwConfig; roadRoute?: RoadRoute;
}) {
  const config = input.config ?? DEFAULT_OTW_CONFIG;
  const serviceMiles = input.roadRoute?.serviceMiles ?? Math.max(0.1, input.straightLineMiles) * ROAD_FACTOR;
  const service: ServiceQuoteInput = {
    serviceAt: new Date(), ...input.options, serviceType: input.serviceType ?? 'FOOD', serviceMiles, extraStops: Math.max(0, input.stops - 2),
  };
  const published = quoteService(config, service);
  const review = reviewQuote(config, service, published.totalCents, input.roadRoute
    ? { route: { drivingMiles: serviceMiles + input.roadRoute.repositionMiles, drivingMinutes: input.roadRoute.drivingMinutes } } : {});
  const result = review.atPublished;
  const monthlyJobs = MONTHLY_JOBS[input.frequency] ?? 0;
  const monthly = monthlyJobs * result.priceCents;
  return {
    version: 2, serviceMiles, publishedCents: published.totalCents, lines: published.lines, floorCents: review.floorCents,
    priceCents: result.priceCents, profitCents: result.contributionCents, margin: result.margin, costs: review.cost, processingCents: result.processingCents,
    targetCents: review.targetCents, recommendedCents: review.recommendedCents, belowFloor: !result.sustainable, reasons: review.reasons,
    route: input.roadRoute ? { drivingMiles: serviceMiles + input.roadRoute.repositionMiles, drivingMinutes: input.roadRoute.drivingMinutes } : null, verified: Boolean(input.roadRoute), distanceMethod: input.roadRoute ? 'HERE_ROAD_ROUTE' : 'STRAIGHT_LINE_PLANNING_MULTIPLIER',
    monthlyJobs, potentialMonthlyRevenueCents: Math.round(monthly), potentialMonthlyProfitCents: Math.round(monthlyJobs * result.contributionCents),
    membershipReview: monthly >= (input.customerType === 'BUSINESS' ? config.routes.STARTER.priceCents : config.plans.BASIC.priceCents),
    consolidationReview: monthlyJobs >= 4,
  };
}
