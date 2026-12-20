import type { DeliveryRefundSubmission } from '@prisma/client';
import type Stripe from 'stripe';
import { getPrisma } from '@/lib/db';
import { prismaTransactionErrorCode } from '@/lib/prisma-transaction-error';
import { getStripe } from '@/lib/stripe';

export function cardRefundSubmissionActive() {
  return process.env.OTW_STRIPE_DELIVERY_REFUNDS_ACTIVE === 'true' &&
    (process.env.OTW_SYNTHETIC_STAGING !== 'true' ||
      (process.env.OTW_STAGING_STRIPE_REFUNDS === 'true' &&
        Date.parse(process.env.OTW_STAGING_STRIPE_VALID_UNTIL ?? '') > Date.now()));
}

function stripeMode() {
  const key = process.env.STRIPE_SECRET_KEY ?? '';
  if (/^(sk|rk|rkcs)_test_/.test(key)) return false;
  if (process.env.VERCEL_ENV === 'production' && process.env.OTW_SYNTHETIC_STAGING !== 'true' &&
      /^(sk|rk|rkcs)_live_/.test(key)) return true;
  return null;
}

function idOf(value: string | { id: string } | null | undefined) {
  return typeof value === 'string' ? value : value?.id;
}

function field(json: unknown, key: string): unknown {
  return json && typeof json === 'object' && key in json ? (json as Record<string, unknown>)[key] : undefined;
}

function matchesRefund(refund: Stripe.Refund, submission: DeliveryRefundSubmission) {
  return refund.object === 'refund' && !!refund.id && refund.amount === submission.amountCents &&
    refund.currency === 'usd' && idOf(refund.charge) === submission.chargeId &&
    idOf(refund.payment_intent) === submission.paymentIntentId &&
    refund.metadata?.otwDisputeId === submission.confirmationId;
}

async function attachRefund(refund: Stripe.Refund, submission: DeliveryRefundSubmission) {
  if (!matchesRefund(refund, submission)) return { outcome: 'needs_reconciliation' } as const;

  const linked = await getPrisma().deliveryRefundSubmission.updateMany({
    where: {
      confirmationId: submission.confirmationId,
      OR: [{ stripeRefundId: null }, { stripeRefundId: refund.id }],
    },
    data: { stripeRefundId: refund.id },
  });
  if (!linked.count) return { outcome: 'needs_reconciliation' } as const;
  return { outcome: 'provider_recorded', providerStatus: refund.status } as const;
}

export async function reconcileDeliveryCardRefund(confirmationId: string) {
  const submission = await getPrisma().deliveryRefundSubmission.findUnique({ where: { confirmationId } });
  if (!submission) return { outcome: 'unavailable' } as const;
  if (stripeMode() !== submission.livemode) return { outcome: 'needs_reconciliation' } as const;

  try {
    const stripe = getStripe();
    if (submission.stripeRefundId) {
      return await attachRefund(await stripe.refunds.retrieve(submission.stripeRefundId), submission);
    }

    const list = await stripe.refunds.list({ charge: submission.chargeId, limit: 100 });
    const matches = list.data.filter((refund) => refund.metadata?.otwDisputeId === confirmationId);
    if (list.has_more || matches.length !== 1) return { outcome: 'needs_reconciliation' } as const;
    return await attachRefund(matches[0], submission);
  } catch {
    return { outcome: 'needs_reconciliation' } as const;
  }
}

export async function submitDeliveryCardRefund(confirmationId: string, adminId: string) {
  if (!cardRefundSubmissionActive()) return { outcome: 'disabled' } as const;
  const livemode = stripeMode();
  if (livemode === null) return { outcome: 'disabled' } as const;

  const db = getPrisma();
  const approval = await db.orderConfirmation.findUnique({
    where: { id: confirmationId },
    select: {
      deliveryRequestId: true, disputeStatus: true, userId: true, refundAmount: true, totalSnapshot: true,
      resolvedByUserId: true, refundSubmission: true,
      deliveryRequest: { select: { userId: true } },
      auditLogs: {
        where: { action: 'DISPUTE_RESOLVED' }, take: 2,
        select: { newState: true, userId: true },
      },
    },
  });
  if (approval?.refundSubmission) return reconcileDeliveryCardRefund(confirmationId);
  const amount = approval?.refundAmount;
  const cents = amount?.mul(100);
  if (!approval || approval.disputeStatus !== 'RESOLVED_APPROVED' || approval.userId !== approval.deliveryRequest.userId ||
      !amount || !cents?.isInteger() || cents.lte(0) || cents.gt(2147483647) ||
      !approval.totalSnapshot || amount.gt(approval.totalSnapshot) || approval.auditLogs.length !== 1 ||
      approval.auditLogs[0].userId !== approval.resolvedByUserId ||
      field(approval.auditLogs[0].newState, 'disputeStatus') !== 'RESOLVED_APPROVED' ||
      field(approval.auditLogs[0].newState, 'approvedAmount') !== amount.toFixed(2)) {
    return { outcome: 'unavailable' } as const;
  }

  const amountCents = cents.toNumber();
  const payments = await db.paymentTransaction.findMany({
    where: {
      orderId: approval.deliveryRequestId,
      userId: approval.userId,
      provider: 'STRIPE', currency: 'usd', status: 'SUCCEEDED', amountCents: { gt: 0 },
      OR: ['order_payment', 'delivery_fee'].map((purpose) => ({ metadata: { path: ['purpose'], equals: purpose } })),
    },
    take: 2,
  });
  const payment = payments[0];
  const intentId = payment?.stripeReference;
  if (payments.length !== 1 || !intentId?.startsWith('pi_') || amountCents > payment.amountCents) {
    return { outcome: 'unverified_payment' } as const;
  }

  const stripe = getStripe();
  let charge: Stripe.Charge;
  try {
    const intent = await stripe.paymentIntents.retrieve(intentId);
    const chargeId = idOf(intent.latest_charge);
    if (intent.id !== intentId || intent.livemode !== livemode || intent.status !== 'succeeded' ||
        intent.currency !== 'usd' || intent.amount_received !== payment.amountCents ||
        intent.metadata?.purpose !== field(payment.metadata, 'purpose') ||
        intent.metadata?.deliveryRequestId !== approval.deliveryRequestId || intent.metadata?.userId !== approval.userId ||
        intent.transfer_data || !chargeId) return { outcome: 'unverified_payment' } as const;

    charge = await stripe.charges.retrieve(chargeId);
    if (charge.id !== chargeId || idOf(charge.payment_intent) !== intentId || charge.livemode !== livemode ||
        charge.currency !== 'usd' || charge.status !== 'succeeded' || !charge.paid || !charge.captured ||
        charge.disputed || charge.amount_captured !== payment.amountCents || charge.transfer ||
        charge.payment_method_details?.type !== 'card') return { outcome: 'unverified_payment' } as const;

    // A manual partial refund can already represent this approval. Require
    // review of any prior refund before using this one-shot submission path.
    const previous = await stripe.refunds.list({ charge: charge.id, limit: 1 });
    if (charge.amount_refunded !== 0 || previous.has_more || previous.data.length) {
      return { outcome: 'existing_refund' } as const;
    }
  } catch {
    return { outcome: 'unverified_payment' } as const;
  }

  let submission: DeliveryRefundSubmission;
  try {
    submission = await db.deliveryRefundSubmission.create({
      data: { confirmationId, chargeId: charge.id, paymentIntentId: intentId, amountCents, livemode, requestedById: adminId },
    });
  } catch (error) {
    if (prismaTransactionErrorCode(error) === 'P2002') return { outcome: 'needs_reconciliation' } as const;
    throw error;
  }

  try {
    const refund = await stripe.refunds.create({
      charge: submission.chargeId, amount: submission.amountCents,
      reason: 'requested_by_customer', metadata: { otwDisputeId: confirmationId },
    }, { idempotencyKey: `otw_delivery_refund:${confirmationId}` });
    return await attachRefund(refund, submission);
  } catch {
    // Retain the reservation if the provider call may have executed.
    return { outcome: 'needs_reconciliation' } as const;
  }
}
