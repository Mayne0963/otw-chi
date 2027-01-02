import { DEFAULT_OTW_CONFIG, type OtwConfig, type ServiceKey } from './otw-config';
import { billableTenths } from './service-quote';

const DRIVER_PAYOUT_RATE = 0.5;
// Earlier memberships include a service-fee waiver. The fee is now inside the start price, so the waiver comes off it.
const LEGACY_FEE_WAIVER: Record<ServiceKey, number> = { FOOD: 200, STORE: 200, FRAGILE: 300, CONCIERGE: 300, RIDE: 200 };
const validMiles = (miles: number | undefined) => Number.isFinite(miles) ? Math.max(0, miles as number) : 0;

/** Standard trip price for existing booking paths. Pass the active configuration's services. */
export function calculatePriceBreakdownCents(params: {
  miles: number; serviceType: ServiceKey; discount?: number; waiveServiceFee?: boolean; services?: OtwConfig['services'];
}) {
  const service = (params.services ?? DEFAULT_OTW_CONFIG.services)[params.serviceType];
  const basePriceCents = service.base + Math.round(billableTenths(validMiles(params.miles)) * service.perMile / 10);
  const discount = Math.max(0, Math.min(1, params.discount ?? 0));
  const discountedBaseCents = Math.round(basePriceCents * (1 - discount));
  const waived = params.waiveServiceFee ? LEGACY_FEE_WAIVER[params.serviceType] : 0;
  return { basePriceCents, discountedBaseCents, totalCents: Math.max(service.minimum, discountedBaseCents - waived) };
}

export function calculateDriverPayoutCents(params: { basePriceCents?: number; miles?: number; serviceType?: ServiceKey; payoutRate?: number }) {
  const payoutRate = Math.max(0, Math.min(1, params.payoutRate ?? DRIVER_PAYOUT_RATE));
  const base = params.basePriceCents ?? calculatePriceBreakdownCents({ miles: params.miles ?? 0, serviceType: params.serviceType ?? 'FOOD' }).basePriceCents;
  return Math.max(0, Math.floor(base * payoutRate));
}
