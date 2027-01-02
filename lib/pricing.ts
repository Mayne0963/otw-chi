import { z } from 'zod';

// Cents. A delivery costs base + serviceFee + perMile for each delivery mile, never less than minimum.
const DEFAULT_PRICE_TABLE = {
  FOOD: { base: 900, perMile: 300, serviceFee: 200, minimum: 2000 },
  STORE: { base: 900, perMile: 300, serviceFee: 200, minimum: 2000 },
  FRAGILE: { base: 1400, perMile: 300, serviceFee: 300, minimum: 2600 },
  CONCIERGE: { base: 1700, perMile: 300, serviceFee: 300, minimum: 2900 },
  RIDE: { base: 400, perMile: 300, serviceFee: 200, minimum: 1500 },
};

type ServiceType = keyof typeof DEFAULT_PRICE_TABLE;
type PriceTable = Record<ServiceType, { base: number; perMile: number; serviceFee: number; minimum: number }>;

const cents = z.number().int().nonnegative().max(100_000);
const prices = z.object({
  base: cents.optional(), perMile: cents.optional(), serviceFee: cents.optional(), minimum: cents.positive().optional(),
}).strict();
const overrides = z.object({
  FOOD: prices.optional(), STORE: prices.optional(), FRAGILE: prices.optional(),
  CONCIERGE: prices.optional(), RIDE: prices.optional(),
}).strict();

/**
 * One source for charged and advertised prices. Set OTW_PRICE_TABLE_JSON to change them without code,
 * for example {"FOOD":{"perMile":325}}. An invalid value is ignored as a whole, never partly applied.
 */
export function getPriceTable(raw = process.env.OTW_PRICE_TABLE_JSON): PriceTable {
  const table: PriceTable = structuredClone(DEFAULT_PRICE_TABLE);
  if (!raw?.trim()) return table;
  try {
    const changes = overrides.parse(JSON.parse(raw));
    for (const service of Object.keys(changes) as ServiceType[]) Object.assign(table[service], changes[service]);
    return table;
  } catch {
    console.error('[pricing] OTW_PRICE_TABLE_JSON is invalid. Using the built-in prices.');
    return structuredClone(DEFAULT_PRICE_TABLE);
  }
}

const DRIVER_PAYOUT_RATE = 0.5;

export function estimatePrice(params: {
  miles: number;
  serviceType: ServiceType;
  tier: 'BASIC' | 'PLUS' | 'EXECUTIVE';
}) {
  return calculateBasePriceCents(params) / 100;
}

export function calculateBasePriceCents(params: {
  miles: number;
  serviceType: ServiceType;
}) {
  const config = getPriceTable()[params.serviceType];
  const miles = Number.isFinite(params.miles) ? Math.max(0, params.miles) : 0;
  const distanceCharge = Math.round(miles * config.perMile);
  return config.base + distanceCharge;
}

export function calculatePriceBreakdownCents(params: {
  miles: number;
  serviceType: ServiceType;
  discount?: number;
  waiveServiceFee?: boolean;
}) {
  const config = getPriceTable()[params.serviceType];
  const basePriceCents = calculateBasePriceCents(params);
  const discount = Math.max(0, Math.min(1, params.discount ?? 0));
  const discountedBaseCents = Math.round(basePriceCents * (1 - discount));
  const serviceFeeCents = params.waiveServiceFee ? 0 : config.serviceFee;
  const totalBeforeFloor = discountedBaseCents + serviceFeeCents;
  const totalCents = Math.max(config.minimum, totalBeforeFloor);

  return {
    basePriceCents,
    discountedBaseCents,
    serviceFeeCents,
    totalCents,
  };
}

export function calculateDriverPayoutCents(params: {
  basePriceCents?: number;
  miles?: number;
  serviceType?: ServiceType;
  payoutRate?: number;
}) {
  const payoutRate = Math.max(0, Math.min(1, params.payoutRate ?? DRIVER_PAYOUT_RATE));
  const basePriceCents = params.basePriceCents ?? calculateBasePriceCents({
    miles: params.miles ?? 0,
    serviceType: params.serviceType ?? 'FOOD',
  });
  return Math.max(0, Math.floor(basePriceCents * payoutRate));
}
