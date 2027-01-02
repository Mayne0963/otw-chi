import 'server-only';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';

/** Customer value of one Mayne Mile. Balances are always stored in cents. */
export const MAYNE_MILE_CENTS = 300;

/** Written on subscriptions sold under the credit model. */
export const CREDIT_MODEL = 'mayne-credit-1';

const cents = z.number().int().nonnegative().max(1_000_000);
const service = z.object({ base: cents, perMile: cents, minimum: cents.positive(), handlingMinutes: z.number().int().nonnegative().max(480) }).strict();
const plan = z.object({ priceCents: cents.positive(), creditsCents: cents.positive() }).strict();
const route = z.object({ priceCents: cents.positive(), visitsPerWeek: z.number().int().min(1).max(7), milesPerMonth: z.number().int().positive().max(20_000) }).strict();

export const otwConfigSchema = z.object({
  services: z.object({ FOOD: service, STORE: service, FRAGILE: service, CONCIERGE: service, RIDE: service }).strict(),
  urgency: z.object({ PRIORITY: cents, EXPRESS: cents, RESCUE: cents, dedicatedHourly: cents.positive() }).strict(),
  extras: z.object({
    additionalStop: cents, waitingPerMinute: cents, includedWaitingMinutes: z.number().int().nonnegative().max(120),
    shoppingPerMinute: cents, shoppingMinimum: cents, returnOrExchange: cents, afterHours: cents, holiday: cents, specialHandling: cents,
    dayStartsHour: z.number().int().min(0).max(23), dayEndsHour: z.number().int().min(1).max(24),
  }).strict(),
  costs: z.object({
    vehicleCentsPerMile: cents, laborCentsPerHour: cents, averageMph: z.number().positive().max(80),
    repositionRate: z.number().min(0).max(2), extraStopMinutes: z.number().int().nonnegative().max(120),
    returnMinutes: z.number().int().nonnegative().max(240),
    processingRate: z.number().min(0).max(0.2), processingFixedCents: cents,
    minimumMargin: z.number().min(0).max(0.6), targetMargin: z.number().min(0).max(0.7), rescueTargetMargin: z.number().min(0).max(0.7), minimumContributionCents: cents,
  }).strict(),
  plans: z.object({ BASIC: plan, PLUS: plan, PRO: plan, ELITE: plan, BLACK: plan }).strict(),
  creditDays: z.number().int().min(30).max(730),
  routes: z.object({ STARTER: route, REGULAR: route, DAILY: route }).strict(),
  routeTerms: z.object({
    hourlyCents: cents.positive(), hoursPerVisit: z.number().positive().max(12), stopsPerVisit: z.number().int().positive().max(40),
    includedWaitingMinutes: z.number().int().nonnegative().max(240), overageMileCents: cents, extraHourCents: cents, extraStopCents: cents,
  }).strict(),
  extend: z.object({ limitCents: cents, organizationLimitCents: cents, minimumDays: z.number().int().min(1).max(730), minimumServices: z.number().int().min(1).max(500) }).strict(),
  serviceArea: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), radiusMiles: z.number().positive().max(300) }).strict(),
  availability: z.object({ acceptingRequests: z.boolean(), acceptingUrgent: z.boolean(), membershipWaitlist: z.boolean(), businessQuotes: z.boolean() }).strict(),
}).strict().refine(c => c.costs.processingRate + Math.max(c.costs.targetMargin, c.costs.rescueTargetMargin) < 0.95, 'Margin and card fee leave no room for a price.')
  .refine(c => c.costs.minimumMargin <= c.costs.targetMargin && c.costs.targetMargin <= c.costs.rescueTargetMargin, 'Margins must rise from minimum to target to Rescue.')
  .refine(c => Object.values(c.plans).every(p => p.creditsCents >= p.priceCents), 'A plan cannot be worth less than its price.')
  .refine(c => c.extras.dayStartsHour < c.extras.dayEndsHour, 'The service day must start before it ends.');

export type OtwConfig = z.infer<typeof otwConfigSchema>;
export type ServiceKey = keyof OtwConfig['services'];
export type PlanKey = keyof OtwConfig['plans'];
export type ActiveConfig = { version: number; config: OtwConfig };

const miles = (count: number) => count * MAYNE_MILE_CENTS;

/** Version 0. An administrator's saved version replaces it without a code change. */
export const DEFAULT_OTW_CONFIG: OtwConfig = {
  services: {
    FOOD: { base: 1500, perMile: 300, minimum: 2500, handlingMinutes: 20 },
    STORE: { base: 1500, perMile: 300, minimum: 2500, handlingMinutes: 20 },
    FRAGILE: { base: 2000, perMile: 300, minimum: 3000, handlingMinutes: 30 },
    CONCIERGE: { base: 2300, perMile: 300, minimum: 3300, handlingMinutes: 35 },
    RIDE: { base: 600, perMile: 300, minimum: 1500, handlingMinutes: 10 },
  },
  urgency: { PRIORITY: 1000, EXPRESS: 2000, RESCUE: 3500, dedicatedHourly: 6000 },
  extras: {
    additionalStop: 1000, waitingPerMinute: 100, includedWaitingMinutes: 10, shoppingPerMinute: 100, shoppingMinimum: 2000,
    returnOrExchange: 1500, afterHours: 2000, holiday: 2500, specialHandling: 1000, dayStartsHour: 7, dayEndsHour: 20,
  },
  // Cautious samples. This repository is public, so OTW's real costs are saved only on the admin Prices & Controls page.
  costs: {
    vehicleCentsPerMile: 76, laborCentsPerHour: 2500, averageMph: 20, repositionRate: 1, extraStopMinutes: 5, returnMinutes: 15,
    processingRate: 0.03, processingFixedCents: 30,
    minimumMargin: 0.25, targetMargin: 0.35, rescueTargetMargin: 0.45, minimumContributionCents: 1000,
  },
  plans: {
    BASIC: { priceCents: 9900, creditsCents: miles(35) }, PLUS: { priceCents: 16900, creditsCents: miles(60) },
    PRO: { priceCents: 26900, creditsCents: miles(95) }, ELITE: { priceCents: 42900, creditsCents: miles(152) },
    BLACK: { priceCents: 69900, creditsCents: miles(248) },
  },
  creditDays: 90,
  routes: {
    STARTER: { priceCents: 52000, visitsPerWeek: 1, milesPerMonth: 130 },
    REGULAR: { priceCents: 156000, visitsPerWeek: 3, milesPerMonth: 390 },
    DAILY: { priceCents: 260000, visitsPerWeek: 5, milesPerMonth: 650 },
  },
  routeTerms: { hourlyCents: 6000, hoursPerVisit: 2, stopsPerVisit: 8, includedWaitingMinutes: 20, overageMileCents: 300, extraHourCents: 6000, extraStopCents: 1000 },
  extend: { limitCents: 10000, organizationLimitCents: 25000, minimumDays: 90, minimumServices: 10 },
  serviceArea: { latitude: 41.0793, longitude: -85.1394, radiusMiles: 25 },
  availability: { acceptingRequests: true, acceptingUrgent: true, membershipWaitlist: true, businessQuotes: true },
};

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
function withDefaults(base: unknown, saved: unknown): unknown {
  if (!isRecord(base) || !isRecord(saved)) return saved ?? base;
  const merged: Record<string, unknown> = { ...saved };
  for (const key of Object.keys(base)) merged[key] = withDefaults(base[key], saved[key]);
  return merged;
}

/** False until the owner has saved real costs. Binding quotes and routes stay blocked until then. */
export const costsConfigured = (config: OtwConfig) => JSON.stringify(config.costs) !== JSON.stringify(DEFAULT_OTW_CONFIG.costs);

type ConfigReader = Pick<PrismaClient, 'otwConfigVersion'>;

/** The only source of prices. Falls back to the built-in version if none is saved or it cannot be read. */
export async function getOtwConfig(db: ConfigReader): Promise<ActiveConfig> {
  try {
    const saved = await db.otwConfigVersion.findFirst({ orderBy: { version: 'desc' } });
    // Settings added after a version was saved take their built-in value.
    if (saved) return { version: saved.version, config: otwConfigSchema.parse(withDefaults(DEFAULT_OTW_CONFIG, saved.config)) };
  } catch (error) {
    console.error('[otw-config] using built-in prices', error instanceof Error ? error.name : 'unknown');
  }
  return { version: 0, config: DEFAULT_OTW_CONFIG };
}

/** Financial switches need an environment change and a release, never an admin click. */
export const otwFeatures = () => ({
  mayneCredits: process.env.OTW_MAYNE_CREDITS_ACTIVE === 'true',
  creditExpiration: process.env.OTW_CREDIT_EXPIRATION_ACTIVE === 'true',
  // Two separate switches: the feature, and the owner's record that operations, insurance and legal are cleared.
  extend: process.env.OTW_EXTEND_ACTIVE === 'true' && process.env.OTW_EXTEND_CLEARED === 'true',
});

/** Sales also need the credit system, so nobody can buy the retired mileage allowances. */
export const membershipSalesActive = () =>
  process.env.OTW_MEMBERSHIP_SALES_ACTIVE === 'true' && otwFeatures().mayneCredits;
