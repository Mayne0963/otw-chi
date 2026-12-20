export const DEFAULT_PROFIT_CONFIG = {
  vehicleCentsPerMile: 76, laborCentsPerHour: 2500, adminCents: 200,
  processingRate: 0.03, processingFixedCents: 30, targetMargin: 0.20,
  minimumCents: 2499,
};
export type ProfitConfig = typeof DEFAULT_PROFIT_CONFIG;
export function calculateProfitQuote(input: {
  serviceMiles: number; repositionMiles: number; minutes: number;
  directExpenseCents?: number; config?: Partial<ProfitConfig>;
}) {
  const c = { ...DEFAULT_PROFIT_CONFIG, ...input.config };
  const extra = input.directExpenseCents ?? 0;
  if ([input.serviceMiles,input.repositionMiles,input.minutes,extra,...Object.values(c)].some(v => !Number.isFinite(v) || v < 0) || c.processingRate + c.targetMargin >= 1) throw new Error('Invalid profit inputs');
  const totalMiles = input.serviceMiles + input.repositionMiles;
  const vehicleCents = Math.ceil(totalMiles * c.vehicleCentsPerMile);
  const laborCents = Math.ceil(input.minutes * c.laborCentsPerHour / 60);
  const operatingCents = vehicleCents + laborCents + c.adminCents + extra;
  let priceCents = Math.ceil(Math.max(c.minimumCents, (operatingCents + c.processingFixedCents + 1)/(1-c.processingRate-c.targetMargin)));
  if (![vehicleCents, laborCents, operatingCents, priceCents].every(Number.isSafeInteger)) throw new Error('Profit quote exceeds supported monetary precision');
  const processing = (price: number) => Math.ceil(price*c.processingRate + c.processingFixedCents);
  while (priceCents - operatingCents - processing(priceCents) < priceCents*c.targetMargin) {
    if (priceCents === Number.MAX_SAFE_INTEGER) throw new Error('Profit quote exceeds supported monetary precision');
    priceCents++;
  }
  const processingCents = processing(priceCents);
  const profitCents = priceCents - operatingCents - processingCents;
  return { version: 1, totalMiles, serviceMiles: input.serviceMiles, repositionMiles: input.repositionMiles, minutes: input.minutes, vehicleCents, laborCents, adminCents:c.adminCents, directExpenseCents:extra, operatingCents, processingCents, priceCents, profitCents, margin:profitCents/priceCents, config:c };
}
export function estimateBookingOpportunity(input: { straightLineMiles: number; stops: number; frequency: string; customerType: string; roadRoute?: {serviceMiles:number;repositionMiles:number;minutes:number}; config?: Partial<ProfitConfig> }) {
  // Planning only: road distance and deadhead must be replaced with verified routing before fulfillment.
  const serviceMiles = Math.max(0.1,input.straightLineMiles)*1.3;
  const repositionMiles = serviceMiles;
  const minutes = Math.ceil((serviceMiles+repositionMiles)*3 + 10 + input.stops*5);
  const quote = calculateProfitQuote({ ...(input.roadRoute ?? {serviceMiles,repositionMiles,minutes}), config: input.config });
  const counts: Record<string,number> = {ONCE:0,WEEKLY:4.33,MULTIPLE_WEEKLY:13,DAILY:22,MONTHLY:1};
  const monthlyJobs = counts[input.frequency] ?? 0;
  return { ...quote, verified:Boolean(input.roadRoute), distanceMethod:input.roadRoute?'HERE_ROAD_ROUTE':'STRAIGHT_LINE_PLANNING_MULTIPLIER', monthlyJobs, potentialMonthlyRevenueCents:Math.round(monthlyJobs*quote.priceCents), potentialMonthlyProfitCents:Math.round(monthlyJobs*quote.profitCents), membershipReview: monthlyJobs*quote.priceCents >= (input.customerType==='BUSINESS'?69900:9900), consolidationReview:monthlyJobs>=4 };
}
