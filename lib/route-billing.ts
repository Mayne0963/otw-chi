import 'server-only';
import type { BusinessRoute, BusinessRouteVisit, Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { recordAudit } from './audit';
import { costsConfigured, type ActiveConfig } from './otw-config';
import { routeOverageRates, validateBusinessRoute } from './service-economics';
import { toServiceTime } from './service-quote';
import { getStripe } from './stripe';

export class RouteError extends Error {}
export const ROUTE_INVOICE_PURPOSE = 'otw_route_invoice';

/** Sandbox only. A live key is always refused, whatever the switch says. */
export function routeInvoicingActive(env: Record<string, string | undefined> = process.env) {
  return env.OTW_ROUTE_INVOICING === 'sandbox' && /^(sk|rk|rkcs)_test_/.test(env.STRIPE_SECRET_KEY ?? '');
}

const termsSchema = z.object({
  visitsPerWeek: z.number(), milesPerMonth: z.number(), minutesPerVisit: z.number(), stopsPerVisit: z.number(), includedWaitingMinutes: z.number(),
  mileCents: z.number(), stopCents: z.number(), hourCents: z.number(),
});
export type RouteTerms = z.infer<typeof termsSchema>;
export const readTerms = (route: Pick<BusinessRoute, 'terms'>) => termsSchema.parse(route.terms);

const routeInput = z.object({
  businessName: z.string().trim().min(2).max(160), contactName: z.string().trim().min(2).max(120), contactEmail: z.string().trim().email().max(254),
  plan: z.enum(['STARTER', 'REGULAR', 'DAILY']), unpaidMilesPerVisit: z.number().min(0).max(300), startsOn: z.string().regex(/^\d{4}-\d{2}-01$/, 'Routes start on the first of a month.'),
});

export async function createRoute(db: PrismaClient, { config, version }: ActiveConfig, actorId: string, input: unknown) {
  const parsed = routeInput.safeParse(input);
  if (!parsed.success) throw new RouteError(parsed.error.issues[0].message);
  if (!costsConfigured(config)) throw new RouteError('Save your real costs on Prices & Controls first.');
  const { plan, startsOn, unpaidMilesPerVisit, ...contact } = parsed.data;
  const offer = config.routes[plan], limits = config.routeTerms;
  const validation = validateBusinessRoute(config, plan, unpaidMilesPerVisit);
  const terms: RouteTerms = {
    visitsPerWeek: offer.visitsPerWeek, milesPerMonth: offer.milesPerMonth, minutesPerVisit: limits.hoursPerVisit * 60, stopsPerVisit: limits.stopsPerVisit,
    includedWaitingMinutes: limits.includedWaitingMinutes, ...routeOverageRates(config),
  };
  return db.$transaction(async tx => {
    const route = await tx.businessRoute.create({
      data: { ...contact, plan, monthlyCents: offer.priceCents, terms, configVersion: version, unpaidTenthsPerVisit: Math.round(unpaidMilesPerVisit * 10),
        startsOn: new Date(startsOn + 'T00:00:00Z'), validation: JSON.parse(JSON.stringify(validation)), createdById: actorId },
    });
    await recordAudit(tx, { actorId, action: 'ROUTE_CREATED', subjectType: 'BUSINESS_ROUTE', subjectId: route.id, after: { plan, monthlyCents: offer.priceCents, passes: validation.passes } });
    return route;
  });
}

export async function setRouteStatus(db: PrismaClient, id: string, actor: { id: string; owner: boolean }, status: 'ACTIVE' | 'PAUSED' | 'ENDED', reason: string) {
  if (reason.trim().length < 5) throw new RouteError('Give a reason.');
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1 FROM "BusinessRoute" WHERE "id" = ${id} FOR UPDATE`;
    const route = await tx.businessRoute.findUnique({ where: { id } });
    if (!route || route.status === 'ENDED' || route.status === status) throw new RouteError('That change is not available.');
    const passes = (route.validation as { passes?: boolean }).passes === true;
    if (status === 'ACTIVE' && !passes && !actor.owner) throw new RouteError('The worst month is below the profit floor. Only the owner can start this route.');
    await recordAudit(tx, { actorId: actor.id, action: 'ROUTE_' + status, subjectType: 'BUSINESS_ROUTE', subjectId: id, reason, before: { status: route.status } });
    return tx.businessRoute.update({ where: { id }, data: { status, ...(status === 'ACTIVE' ? { activatedAt: route.activatedAt ?? new Date(), ...(passes ? {} : { overrideReason: reason }) } : {}), ...(status === 'ENDED' ? { endedAt: new Date() } : {}) } });
  });
}

const count = z.number().int().min(0).max(5000);
const visitInput = z.object({
  id: z.string().uuid(), servedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), miles: z.number().min(0).max(1000), minutes: count.max(1440), stops: count.max(100),
  approvedMiles: z.number().min(0).max(1000).default(0), approvedMinutes: count.max(1440).default(0), approvedStops: count.max(100).default(0), approvalNote: z.string().trim().max(500).default(''),
});

export async function recordVisit(db: PrismaClient, routeId: string, actorId: string, input: unknown) {
  const parsed = visitInput.safeParse(input);
  if (!parsed.success) throw new RouteError('Check the visit details.');
  const v = parsed.data;
  if ((v.approvedMiles || v.approvedMinutes || v.approvedStops) && v.approvalNote.length < 5) throw new RouteError('Say who approved the extra work and when.');
  const servedOn = new Date(v.servedOn + 'T00:00:00Z');
  if (Number.isNaN(servedOn.getTime()) || v.servedOn > toServiceTime(new Date()).slice(0, 10)) throw new RouteError('The visit date cannot be in the future.');
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1 FROM "BusinessRoute" WHERE "id" = ${routeId} FOR UPDATE`;
    const route = await tx.businessRoute.findUnique({ where: { id: routeId } });
    if (route?.status !== 'ACTIVE' || servedOn < route.startsOn) throw new RouteError('This route is not active for that date.');
    const replay = await tx.businessRouteVisit.findUnique({ where: { id: v.id } });
    if (replay) return replay;
    if (await tx.businessRouteInvoice.findUnique({ where: { routeId_period: { routeId, period: v.servedOn.slice(0, 7) } } })) throw new RouteError('That month is already invoiced.');
    return tx.businessRouteVisit.create({
      data: { id: v.id, routeId, servedOn, mileTenths: Math.round(v.miles * 10), minutes: v.minutes, stops: v.stops, approvedMileTenths: Math.round(v.approvedMiles * 10),
        approvedMinutes: v.approvedMinutes, approvedStops: v.approvedStops, approvalNote: v.approvalNote || null, recordedById: actorId },
    });
  });
}

/**
 * The monthly price is the same in four- and five-week months: it averages 52 weeks over 12 months.
 * Miles are pooled for the month. Time and stops are per visit, and time includes driving between stops, loading and waiting.
 * Work above a limit is billed only up to the amount the customer approved.
 */
export function routeInvoiceLines(monthlyCents: number, terms: RouteTerms, visits: Array<Pick<BusinessRouteVisit, 'mileTenths' | 'minutes' | 'stops' | 'approvedMileTenths' | 'approvedMinutes' | 'approvedStops'>>) {
  const sum = (pick: (visit: (typeof visits)[number]) => number) => visits.reduce((total, visit) => total + pick(visit), 0);
  const excessTenths = Math.max(0, sum(v => v.mileTenths) - terms.milesPerMonth * 10);
  const tenths = Math.min(excessTenths, sum(v => v.approvedMileTenths));
  const stops = sum(v => Math.min(v.approvedStops, Math.max(0, v.stops - terms.stopsPerVisit)));
  const quarters = sum(v => Math.ceil(Math.min(v.approvedMinutes, Math.max(0, v.minutes - terms.minutesPerVisit)) / 15));
  const lines = [
    { label: 'Monthly route service', cents: monthlyCents },
    { label: `${(tenths / 10).toFixed(1)} extra route miles`, cents: Math.round(tenths * terms.mileCents / 10) },
    { label: `${stops} extra stops`, cents: stops * terms.stopCents },
    { label: `${quarters * 15} extra minutes`, cents: Math.round(quarters * terms.hourCents / 4) },
  ].filter(line => line.cents > 0);
  return { lines, totalCents: lines.reduce((total, line) => total + line.cents, 0), unapprovedMiles: (excessTenths - tenths) / 10 };
}

export function previousPeriod(now: Date) {
  const [year, month] = toServiceTime(now).split('-').map(Number);
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
}
const periodRange = (period: string) => {
  const [year, month] = period.split('-').map(Number);
  return { gte: new Date(Date.UTC(year, month - 1, 1)), lt: new Date(Date.UTC(year, month, 1)) };
};

async function prepare(db: PrismaClient, routeId: string, period: string) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1 FROM "BusinessRoute" WHERE "id" = ${routeId} FOR UPDATE`;
    const existing = await tx.businessRouteInvoice.findUnique({ where: { routeId_period: { routeId, period } } });
    if (existing) return existing;
    const range = periodRange(period);
    const route = await tx.businessRoute.findUnique({ where: { id: routeId }, include: { visits: { where: { servedOn: range } } } });
    if (route?.status !== 'ACTIVE' || route.startsOn >= range.lt) return null;
    // A month with no recorded service is left for a person to review.
    if (!route.visits.length) return null;
    const { lines, totalCents } = routeInvoiceLines(route.monthlyCents, readTerms(route), route.visits);
    return tx.businessRouteInvoice.create({ data: { routeId, period, lines, totalCents, livemode: false } });
  });
}

/** Safe to repeat: each route has one row per month and every Stripe request carries a fixed idempotency key. */
export async function invoiceRoute(db: PrismaClient, routeId: string, period: string) {
  if (!routeInvoicingActive()) throw new RouteError('Route invoicing is off.');
  const invoice = await prepare(db, routeId, period);
  if (!invoice || invoice.status !== 'PREPARED') return invoice;
  const route = await db.businessRoute.findUniqueOrThrow({ where: { id: routeId } });
  const key = (step: string) => ({ idempotencyKey: `otw-route:${invoice.id}:${step}` });
  const metadata = { purpose: ROUTE_INVOICE_PURPOSE, routeInvoiceId: invoice.id };
  try {
    const stripe = getStripe();
    const customer = await stripe.customers.create({ email: route.contactEmail, name: route.businessName, metadata: { routeId } }, { idempotencyKey: `otw-route-customer:${routeId}` });
    if (customer.livemode !== false) throw new RouteError('Expected a sandbox customer');
    const draft = invoice.stripeInvoiceId ? await stripe.invoices.retrieve(invoice.stripeInvoiceId) : await stripe.invoices.create({
      customer: customer.id, collection_method: 'send_invoice', days_until_due: 15, currency: 'usd', auto_advance: false, pending_invoice_items_behavior: 'exclude',
      description: `OTW route service, ${period}`, metadata,
    }, key('invoice'));
    if (!draft.id || draft.livemode !== false) throw new RouteError('Expected a sandbox invoice');
    await db.businessRouteInvoice.update({ where: { id: invoice.id }, data: { stripeInvoiceId: draft.id } });
    for (const [index, line] of (invoice.lines as Array<{ label: string; cents: number }>).entries()) {
      await stripe.invoiceItems.create({ customer: customer.id, invoice: draft.id, amount: line.cents, currency: 'usd', description: line.label, metadata }, key('line-' + index));
    }
    const ready = draft.status === 'draft' ? await stripe.invoices.finalizeInvoice(draft.id, { auto_advance: false }, key('finalize')) : draft;
    if (ready.total !== invoice.totalCents || ready.livemode !== false) throw new RouteError('Invoice total mismatch');
    // A payment event may already have arrived, so never move a paid invoice back.
    await db.businessRouteInvoice.updateMany({ where: { id: invoice.id, status: 'PREPARED' }, data: { status: 'OPEN', lastError: null } });
  } catch (error) {
    await db.businessRouteInvoice.update({ where: { id: invoice.id }, data: { lastError: error instanceof RouteError ? error.message : 'Stripe request failed' } });
  }
  return db.businessRouteInvoice.findUnique({ where: { id: invoice.id } });
}

/** Daily job. Prepares last month's invoices and finishes any that stopped part-way. */
export async function runRouteInvoicing(db: PrismaClient, now = new Date()) {
  if (!routeInvoicingActive()) return 0;
  const period = previousPeriod(now);
  const routes = await db.businessRoute.findMany({
    where: { status: 'ACTIVE', startsOn: { lt: periodRange(period).lt }, invoices: { none: { period, status: { not: 'PREPARED' } } } }, select: { id: true }, take: 50,
  });
  for (const { id } of routes) await invoiceRoute(db, id, period);
  return routes.length;
}

export async function recordRoutePayment(tx: Prisma.TransactionClient, event: { livemode: boolean; id: string }, paid: { id?: string; metadata?: Record<string, string> | null; amount_paid: number; currency: string }) {
  const row = await tx.businessRouteInvoice.findUnique({ where: { id: paid.metadata?.routeInvoiceId ?? '' } });
  if (!row || event.livemode !== row.livemode || (row.stripeInvoiceId && row.stripeInvoiceId !== paid.id) || paid.amount_paid !== row.totalCents || paid.currency !== 'usd') throw new Error('Route invoice mismatch');
  if (row.status === 'PAID') return;
  await tx.businessRouteInvoice.update({ where: { id: row.id }, data: { status: 'PAID', paidAt: new Date(), stripeInvoiceId: paid.id } });
  await recordAudit(tx, { actorId: 'stripe:' + event.id, action: 'ROUTE_INVOICE_PAID', subjectType: 'ROUTE_INVOICE', subjectId: row.id, after: { cents: paid.amount_paid } });
}
