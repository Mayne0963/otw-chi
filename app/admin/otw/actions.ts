'use server';
import { Prisma } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import { isOwner } from '@/lib/owner';
import { createRoute, invoiceRoute, previousPeriod, recordVisit, RouteError, setRouteStatus } from '@/lib/route-billing';
import { recordAudit } from '@/lib/audit';
import { requireRole } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { canEmailCustomers, sendTransactionalEmail } from '@/lib/email/transactional';
import { adjustCredits, CreditError, revokeIssuance } from '@/lib/mayne-credits';
import { getOtwConfig, otwConfigSchema } from '@/lib/otw-config';
import * as extend from '@/lib/otw-extend';
import { renderEmail } from '@/lib/owner-notification';
import { formatCents, fromServiceTime } from '@/lib/service-quote';
import { cancelQuote, completeQuote, createServiceQuote, QuoteError, quoteInputSchema, recordQuotePayment, refundQuoteCredits } from '@/lib/service-quotes';

export type ActionState = { error?: string; ok?: string; link?: string };
class InputError extends Error {}

const text = (data: FormData, name: string) => String(data.get(name) ?? '').trim();
const number = (data: FormData, name: string) => {
  const value = text(data, name);
  if (!value) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new InputError('Check the numbers.');
  return parsed;
};
/** Dollars typed by a person become whole cents, or an error. */
const money = (data: FormData, name: string) => {
  const value = text(data, name).replace(/^\$/, '').replace(/,/g, '');
  if (!value) return undefined;
  if (!/^-?\d{1,7}(\.\d{1,2})?$/.test(value)) throw new InputError('Enter dollars, like 35 or 35.50.');
  return Math.round(Number(value) * 100);
};
const required = <T,>(value: T | undefined, message: string) => { if (value === undefined) throw new InputError(message); return value; };

const ownerOnly = (owner: boolean) => { if (!owner) throw new InputError('Only the owner can do this. The owner list is set in Vercel.'); };

async function run(work: (actorId: string, owner: boolean) => Promise<ActionState>): Promise<ActionState> {
  const admin = await requireRole(['ADMIN']);
  try {
    const result = await work(admin.id, isOwner(admin.email));
    revalidatePath('/admin/otw', 'layout');
    return result;
  } catch (error) {
    if ([InputError, QuoteError, CreditError, RouteError, extend.ExtendError].some(type => error instanceof type)) return { error: (error as Error).message };
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2021', 'P2022'].includes(error.code)) return { error: 'The database update for this feature has not been applied yet.' };
    console.error('[otw-admin] action failed', error instanceof Error ? error.name : 'unknown');
    return { error: 'This could not be saved. Refresh the page and try again.' };
  }
}

export const saveConfig = async (_: ActionState, data: FormData) => run(async (actorId, owner) => {
  ownerOnly(owner);
  const reason = text(data, 'reason');
  if (reason.length < 5) throw new InputError('Write a short reason for the change.');
  const db = getPrisma();
  const active = await getOtwConfig(db);
  if (number(data, 'version') !== active.version) throw new InputError('Someone saved a newer version. Refresh the page first.');
  const next = structuredClone(active.config) as unknown as Record<string, unknown>;
  const apply = (node: Record<string, unknown>, path: string[]) => {
    for (const [key, value] of Object.entries(node)) {
      const name = [...path, key].join('.');
      if (value && typeof value === 'object') apply(value as Record<string, unknown>, [...path, key]);
      else if (typeof value === 'boolean') node[key] = data.get(name) === 'on';
      else node[key] = Number(text(data, name) || NaN);
    }
  };
  apply(next, []);
  const parsed = otwConfigSchema.safeParse(next);
  if (!parsed.success) throw new InputError(`${parsed.error.issues[0].path.join(' ')}: ${parsed.error.issues[0].message}`);
  if (JSON.stringify(parsed.data) === JSON.stringify(active.config)) throw new InputError('Nothing was changed.');
  await db.$transaction(async tx => {
    await tx.otwConfigVersion.create({ data: { version: active.version + 1, config: parsed.data, reason, createdById: actorId } });
    await recordAudit(tx, { actorId, action: 'CONFIG_CHANGED', subjectType: 'CONFIG', subjectId: String(active.version + 1), reason, before: active.config, after: parsed.data });
  });
  return { ok: `Saved as version ${active.version + 1}. New quotes use it now; earlier quotes keep their prices.` };
});

export const createQuote = async (_: ActionState, data: FormData) => run(async (actorId, ownerApproved) => {
  const db = getPrisma();
  const leadId = text(data, 'leadId');
  const parsed = quoteInputSchema.safeParse({
    serviceType: text(data, 'serviceType'), serviceMiles: number(data, 'serviceMiles'), serviceAt: fromServiceTime(text(data, 'serviceAt')), urgency: text(data, 'urgency'),
    extraStops: number(data, 'extraStops') ?? 0, shoppingMinutes: number(data, 'shoppingMinutes') ?? 0, waitingMinutes: number(data, 'waitingMinutes') ?? 0,
    returnOrExchange: data.get('returnOrExchange') === 'on', specialHandling: data.get('specialHandling') === 'on', dedicatedHours: number(data, 'dedicatedHours'),
  });
  if (!parsed.success) throw new InputError('Check the trip details.');
  const drivingMiles = number(data, 'drivingMiles'), drivingMinutes = number(data, 'drivingMinutes');
  if ((drivingMiles === undefined) !== (drivingMinutes === undefined)) throw new InputError('Enter both total driving miles and minutes, or neither.');
  if (drivingMiles !== undefined && (drivingMiles < parsed.data.serviceMiles || drivingMinutes! <= 0)) throw new InputError('Total driving cannot be shorter than the trip.');
  const { quote, token } = await createServiceQuote(db, await getOtwConfig(db), {
    leadId, actorId, service: parsed.data, priceCents: required(money(data, 'price'), 'Enter a price.'), validHours: number(data, 'validHours') ?? 48,
    route: drivingMiles === undefined ? undefined : { drivingMiles, drivingMinutes: drivingMinutes! }, otherCents: money(data, 'otherCosts'),
    ownerApproved, overrideReason: text(data, 'overrideReason'), customerNote: text(data, 'customerNote'),
  });
  const origin = process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_URL ? 'https://' + process.env.VERCEL_URL : process.env.NEXT_PUBLIC_APP_URL || 'https://ontheeway.com';
  const link = `${origin}/quote/${token}`;
  if (data.get('email') !== 'on') return { ok: 'Quote saved. Copy this link to the customer now; it is not shown again.', link };
  const lead = await db.otwLead.findUnique({ where: { id: leadId }, select: { email: true } });
  if (!lead?.email || !canEmailCustomers()) return { ok: 'Quote saved, but customer email is not set up. Copy this link to them.', link };
  try {
    await sendTransactionalEmail({ toEmail: lead.email, subject: 'Your OTW quote is ready', idempotencyKey: 'quote-' + quote.id, replyTo: process.env.CONTACT_NOTIFICATION_EMAIL?.trim() || undefined,
      ...renderEmail([['Price', formatCents(quote.priceCents)], ['Review and approve', link]], 'Please review your quote. Nothing is scheduled until you approve it.') });
    return { ok: 'Quote saved and emailed to the customer.', link };
  } catch {
    return { ok: 'Quote saved, but the email did not go out. Copy this link to the customer.', link };
  }
});

export const updateQuote = async (_: ActionState, data: FormData) => run(async actorId => {
  const db = getPrisma(), id = text(data, 'quoteId');
  switch (text(data, 'step')) {
    case 'cancel': await cancelQuote(db, id, actorId, text(data, 'reason')); return { ok: 'Canceled. Any Mayne Miles used were returned.' };
    case 'complete': await completeQuote(db, id, actorId, { drivingMiles: number(data, 'drivingMiles'), minutes: number(data, 'minutes'), otherCents: money(data, 'otherCosts') ?? 0, paymentMethod: text(data, 'paymentMethod') }); return { ok: 'Trip saved.' };
    case 'paid': await recordQuotePayment(db, id, actorId, required(money(data, 'amount'), 'Enter the amount received.')); return { ok: 'Payment recorded.' };
    case 'refund': await refundQuoteCredits(db, id, { cents: required(money(data, 'amount'), 'Enter an amount.'), key: text(data, 'key'), actorId, reason: text(data, 'reason') }); return { ok: 'Mayne Miles returned.' };
    default: throw new InputError('Choose a step.');
  }
});

async function customer(email: string) {
  const user = await getPrisma().user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true } });
  if (!email || !user) throw new InputError('No customer has that email address.');
  return user.id;
}

export const changeCredits = async (_: ActionState, data: FormData) => run(async actorId => {
  const db = getPrisma();
  if (text(data, 'invoiceId')) {
    if (text(data, 'reason').length < 5) throw new InputError('Give a reason.');
    const result = await db.$transaction(tx => revokeIssuance(tx, { invoiceId: text(data, 'invoiceId'), actorId, reason: text(data, 'reason') }));
    return { ok: `Removed ${formatCents(result.removedCents)}. Already spent: ${formatCents(result.alreadySpentCents)}.` };
  }
  const userId = await customer(text(data, 'email'));
  const { config } = await getOtwConfig(db);
  await db.$transaction(tx => adjustCredits(tx, { userId, key: text(data, 'key'), cents: required(money(data, 'amount'), 'Enter an amount.'), reason: text(data, 'reason'), actorId, config }));
  return { ok: 'Balance updated.' };
});

export const reviewExtend = async (_: ActionState, data: FormData) => run(async (actorId, owner) => {
  ownerOnly(owner);
  const db = getPrisma();
  const status = text(data, 'status');
  if (status !== 'PENDING' && status !== 'APPROVED' && status !== 'SUSPENDED') throw new InputError('Choose a status.');
  const userId = await customer(text(data, 'email'));
  await extend.reviewExtendAccount(db, (await getOtwConfig(db)).config, {
    userId, actorId, status, limitCents: money(data, 'limit') ?? 0, reason: text(data, 'reason'), identity: data.get('identity') === 'on',
    address: data.get('address') === 'on', backupPayment: data.get('backupPayment') === 'on', standing: data.get('standing') === 'on',
  });
  return { ok: 'Review saved.' };
});

export const updateAdvance = async (_: ActionState, data: FormData) => run(async (actorId, owner) => {
  const db = getPrisma(), id = text(data, 'advanceId'), reason = text(data, 'reason');
  const amount = () => required(money(data, 'amount'), 'Enter an amount.');
  switch (text(data, 'step')) {
    case 'approve': ownerOnly(owner); await extend.approveAdvance(db, (await getOtwConfig(db)).config, id, actorId, text(data, 'representativeId')); break;
    case 'purchase': await extend.recordPurchase(db, id, actorId, { merchant: text(data, 'merchant'), receiptReference: text(data, 'receipt'), totalCents: amount(), substitutionsApproved: data.get('substitutions') === 'on' }); break;
    case 'collect': await extend.recordCollection(db, id, actorId, { key: text(data, 'key'), cents: amount() }); break;
    case 'failed': await extend.recordFailedPayment(db, id, actorId, reason); break;
    case 'return': await extend.recordReturn(db, id, actorId, amount(), reason); break;
    case 'reconcile': await extend.reconcile(db, id, actorId, amount(), reason); break;
    case 'cancel': await extend.cancelAdvance(db, id, actorId, reason); break;
    default: throw new InputError('Choose a step.');
  }
  return { ok: 'Saved.' };
});


export const addRoute = async (_: ActionState, data: FormData) => run(async actorId => {
  const db = getPrisma();
  const route = await createRoute(db, await getOtwConfig(db), actorId, {
    businessName: text(data, 'businessName'), contactName: text(data, 'contactName'), contactEmail: text(data, 'contactEmail'), plan: text(data, 'plan'),
    unpaidMilesPerVisit: number(data, 'unpaidMiles') ?? -1, startsOn: text(data, 'startsOn') + '-01',
  });
  return { ok: (route.validation as { passes: boolean }).passes ? 'Route saved. Start it when the customer has agreed in writing.' : 'Route saved, but a full month is below the profit floor. Only the owner can start it.' };
});

export const updateRoute = async (_: ActionState, data: FormData) => run(async (actorId, owner) => {
  const db = getPrisma(), id = text(data, 'routeId'), step = text(data, 'step');
  if (step === 'ACTIVE' || step === 'PAUSED' || step === 'ENDED') {
    await setRouteStatus(db, id, { id: actorId, owner }, step, text(data, 'reason'));
    return { ok: 'Route updated.' };
  }
  if (step === 'visit') {
    await recordVisit(db, id, actorId, { id: text(data, 'key'), servedOn: text(data, 'servedOn'), miles: number(data, 'miles'), minutes: number(data, 'minutes'), stops: number(data, 'stops'),
      approvedMiles: number(data, 'approvedMiles'), approvedMinutes: number(data, 'approvedMinutes'), approvedStops: number(data, 'approvedStops'), approvalNote: text(data, 'approvalNote') });
    return { ok: 'Visit saved.' };
  }
  if (step === 'invoice') {
    const invoice = await invoiceRoute(db, id, previousPeriod(new Date()));
    if (!invoice) throw new InputError('There is no recorded service for last month.');
    if (invoice.lastError) throw new InputError(`${invoice.lastError}. It will try again tomorrow.`);
    return { ok: `Sandbox invoice for ${invoice.period}: ${formatCents(invoice.totalCents)}, ${invoice.status.toLowerCase()}.` };
  }
  throw new InputError('Choose a step.');
});
