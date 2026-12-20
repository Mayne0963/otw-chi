import type { Prisma } from '@prisma/client';
import type Stripe from 'stripe';

type RefundEvent = Stripe.RefundCreatedEvent | Stripe.RefundUpdatedEvent | Stripe.RefundFailedEvent;

const statusOrder = {
  pending: 0,
  requires_action: 0,
  succeeded: 1,
  canceled: 2,
  failed: 2,
} as const;

function statusRank(status: string | null): number {
  return status && Object.hasOwn(statusOrder, status) ? statusOrder[status as keyof typeof statusOrder] : -1;
}

function reference(value: string | { id: string } | null | undefined) {
  return typeof value === 'string' ? value : value?.id ?? null;
}

export async function recordStripeRefund(db: Prisma.TransactionClient, event: RefundEvent) {
  const refund = event.data.object;
  const rank = statusRank(refund.status);
  if (typeof refund.id !== 'string' || !refund.id || refund.object !== 'refund' ||
      typeof event.livemode !== 'boolean' || refund.status === null || rank < 0 ||
      !Number.isInteger(refund.amount) || refund.amount <= 0 || refund.amount > 2147483647 ||
      !/^[a-z]{3}$/.test(refund.currency) ||
      !Number.isSafeInteger(refund.created) || refund.created <= 0 ||
      !Number.isSafeInteger(event.created) || event.created < refund.created) {
    throw new Error('Invalid Stripe refund evidence');
  }

  const key = {
    stripeAccountId: event.account ?? 'platform',
    livemode: event.livemode,
    stripeRefundId: refund.id,
  };
  const where = { stripeAccountId_livemode_stripeRefundId: key };
  const identity = {
    amountMinor: refund.amount,
    currency: refund.currency,
    stripeCreatedAt: new Date(refund.created * 1000),
  };
  const observed = {
    chargeId: reference(refund.charge),
    paymentIntentId: reference(refund.payment_intent),
    balanceTransactionId: reference(refund.balance_transaction),
    failureBalanceTransactionId: reference(refund.failure_balance_transaction),
    status: refund.status,
    lastStripeEventAt: new Date(event.created * 1000),
    lastStripeEventId: event.id,
  };

  const existing = await db.stripeRefund.findUnique({ where });
  if (!existing) {
    await db.stripeRefund.create({ data: { ...key, ...identity, ...observed } });
    return;
  }
  if (existing.amountMinor !== identity.amountMinor || existing.currency !== identity.currency ||
      existing.stripeCreatedAt.getTime() !== identity.stripeCreatedAt.getTime() ||
      (existing.chargeId && observed.chargeId && existing.chargeId !== observed.chargeId) ||
      (existing.paymentIntentId && observed.paymentIntentId && existing.paymentIntentId !== observed.paymentIntentId)) {
    throw new Error('Stripe refund identity mismatch');
  }

  const elapsed = observed.lastStripeEventAt.getTime() - existing.lastStripeEventAt.getTime();
  const existingRank = statusRank(existing.status);
  // Delivery can be reordered. A failed refund can follow success, while a
  // delayed pending or success snapshot cannot reinstate a failed refund.
  if (elapsed < 0 || rank < existingRank ||
      (elapsed === 0 && rank === existingRank && event.id <= existing.lastStripeEventId)) return;

  await db.stripeRefund.update({
    where,
    data: {
      ...observed,
      chargeId: observed.chargeId ?? existing.chargeId,
      paymentIntentId: observed.paymentIntentId ?? existing.paymentIntentId,
      balanceTransactionId: observed.balanceTransactionId ?? existing.balanceTransactionId,
      failureBalanceTransactionId: observed.failureBalanceTransactionId ?? existing.failureBalanceTransactionId,
    },
  });
}
