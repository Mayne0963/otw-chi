import 'server-only';
import type { Prisma, PrismaClient } from '@prisma/client';
import type Stripe from 'stripe';
import { settleReversal } from './mayne-credits';
import { CREDIT_MODEL, otwFeatures } from './otw-config';
import { getStripe } from './stripe';

const id = (value: string | { id: string } | null | undefined) => typeof value === 'string' ? value : value?.id;
const DISPUTE_HOLDS = new Set(['needs_response', 'under_review', 'lost']);

function chargeOf(event: Stripe.Event) {
  if (event.type === 'charge.refunded' || event.type === 'charge.refund.updated') {
    const object = event.data.object as Stripe.Charge | Stripe.Refund;
    return object.object === 'charge' ? object.id : id(object.charge);
  }
  if (event.type === 'refund.created' || event.type === 'refund.updated' || event.type === 'refund.failed') return id((event.data.object as Stripe.Refund).charge);
  if (event.type.startsWith('charge.dispute.')) return id((event.data.object as Stripe.Dispute).charge);
}

/**
 * Reads the current totals from Stripe instead of trusting the event, so repeated, late and out-of-order
 * events all lead to the same result. Runs outside the database transaction.
 */
export async function prepareMembershipRefund(db: PrismaClient, event: Stripe.Event) {
  const chargeId = chargeOf(event);
  if (!chargeId || event.account) return null;
  // No credit membership can exist before credit sales begin, so other refunds are left exactly as they were.
  if (!otwFeatures().mayneCredits && !await db.mayneCreditOperation.findFirst({ where: { type: 'ISSUE' }, select: { key: true } }).catch(() => null)) return null;
  const stripe = getStripe();
  const charge = await stripe.charges.retrieve(chargeId) as Stripe.Charge & { invoice?: string | { id: string } | null };
  const invoiceId = id(charge.invoice);
  if (!invoiceId) return null;
  if (charge.id !== chargeId || charge.livemode !== event.livemode) throw new Error('Refund charge mismatch');
  const invoice = await stripe.invoices.retrieve(invoiceId) as Stripe.Invoice & { subscription_details?: { metadata?: Record<string, string> | null } | null };
  const metadata = invoice.subscription_details?.metadata ?? invoice.parent?.subscription_details?.metadata;
  if (metadata?.creditModel !== CREDIT_MODEL) return null;
  let disputedCents = 0;
  if (charge.disputed) {
    for await (const dispute of stripe.disputes.list({ charge: chargeId, limit: 100 })) if (DISPUTE_HOLDS.has(dispute.status)) disputedCents += dispute.amount;
  }
  if (![charge.amount_captured, charge.amount_refunded, disputedCents].every(n => Number.isSafeInteger(n) && n >= 0) || charge.currency !== 'usd' || !charge.amount_captured) throw new Error('Invalid refund totals');
  return { invoiceId, userId: metadata.userId ?? null, paidCents: charge.amount_captured, refundedCents: charge.amount_refunded, disputedCents };
}

export async function recordMembershipRefund(tx: Prisma.TransactionClient, totals: NonNullable<Awaited<ReturnType<typeof prepareMembershipRefund>>>, eventId: string) {
  const { invoiceId, ...data } = totals;
  await tx.membershipCreditReversal.upsert({ where: { invoiceId }, create: { invoiceId, ...data }, update: { ...data, source: 'STRIPE' } });
  await settleReversal(tx, invoiceId, 'stripe:' + eventId);
}
