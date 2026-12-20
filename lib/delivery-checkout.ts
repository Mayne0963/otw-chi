import type { Prisma } from '@prisma/client';
import type Stripe from 'stripe';
import { redeemPromoCode } from '@/lib/promo-code';

export class DeliveryCheckoutMismatch extends Error {}

// Both the authenticated return and signed webhook use this transaction.
// A different payer (for example an administrator) never changes the order owner.
export async function settleDeliveryCheckout(
  prisma: Prisma.TransactionClient,
  session: Stripe.Checkout.Session,
  expectedRequestId?: string,
): Promise<Record<string, unknown> | undefined> {
  const metadata = session.metadata;
  const id = metadata?.deliveryRequestId || session.client_reference_id;
  if (
    !id ||
    (expectedRequestId && expectedRequestId !== id) ||
    (session.client_reference_id && session.client_reference_id !== id) ||
    metadata?.purpose !== 'order_payment' ||
    session.mode !== 'payment' ||
    session.status !== 'complete' ||
    session.currency !== 'usd' ||
    session.amount_total === null ||
    session.amount_total < 0 ||
    !(
      session.payment_status === 'paid' ||
      (session.payment_status === 'no_payment_required' && session.amount_total === 0)
    )
  ) {
    throw new DeliveryCheckoutMismatch();
  }
  const draft = await prisma.deliveryRequest.findUnique({
    where: { id },
    select: {
      id: true,
      userId: true,
      status: true,
      deliveryCheckoutSessionId: true,
      deliveryFeeCents: true,
      deliveryPaymentIntentId: true,
      overageBillingMode: true,
      overageStatus: true,
      overageMiles: true,
      overageCents: true,
      serviceType: true,
      pickupAddress: true,
      dropoffAddress: true,
      notes: true,
      serviceMilesFinal: true,
      couponCode: true,
      discountCents: true,
      tipCents: true,
    },
  });
  const internal = Number(metadata.discountCents || 0);
  const provider = session.total_details?.amount_discount ?? 0;
  // OTW and Stripe promotions are mutually exclusive. Older receipts may repeat the same discount.
  if (internal && provider && internal !== provider) throw new DeliveryCheckoutMismatch();
  const discountCents = internal || provider;
  if (
    !draft ||
    draft.status === 'CANCELED' ||
    draft.deliveryPaymentIntentId ||
    draft.deliveryCheckoutSessionId !== session.id ||
    !draft.deliveryFeeCents ||
    !Number.isSafeInteger(internal) ||
    internal < 0 ||
    provider < 0 ||
    session.amount_total + discountCents !== draft.deliveryFeeCents ||
    (metadata.deliveryFeeCents && Number(metadata.deliveryFeeCents) !== draft.deliveryFeeCents)
  ) {
    throw new DeliveryCheckoutMismatch();
  }

  const intentId =
    typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
  const stripeReference = intentId ?? session.id;
  const inserted = await prisma.paymentTransaction.createMany({
    skipDuplicates: true,
    data: {
      provider: 'STRIPE',
      currency: 'usd',
      status: 'SUCCEEDED',
      stripeReference,
      userId: draft.userId,
      orderId: id,
      amountCents: session.amount_total,
      metadata: { purpose: 'order_payment', stripeCheckoutSessionId: session.id, livemode: session.livemode },
    },
  });
  if (!inserted.count) {
    const existing = await prisma.paymentTransaction.findUnique({ where: { stripeReference } });
    if (
      !existing ||
      existing.orderId !== id ||
      existing.userId !== draft.userId ||
      existing.amountCents !== session.amount_total
    )
      throw new DeliveryCheckoutMismatch();
    return;
  }

  const couponCode = metadata.couponCode || null;
  const promoCodeId = metadata.promoCodeId;
  if (promoCodeId) {
    const userId = metadata.userId || draft.userId;
    const previous = await prisma.promoRedemption.findUnique({
      where: { promoCodeId_userId: { promoCodeId, userId } },
    });
    if (previous && previous.orderId !== draft.id) throw new DeliveryCheckoutMismatch();
    if (!previous) await redeemPromoCode(promoCodeId, userId, draft.id, prisma);
  }
  await prisma.deliveryRequest.update({
    where: { id: draft.id },
    data: {
      deliveryFeePaid: true,
      paymentRequired:
        draft.overageBillingMode === 'INSTANT' &&
        draft.overageStatus !== 'PAID' &&
        draft.overageMiles > 0 &&
        draft.overageCents > 0,
      ...(couponCode ? { couponCode } : {}),
      ...(discountCents ? { discountCents } : {}),
    },
  });
  return {
    schemaVersion: 1,
    requestId: session.id,
    submittedAt: new Date((session.created ?? Math.floor(Date.now() / 1000)) * 1000).toISOString(),
    businessType: 'otw',
    feature: 'payments',
    action: 'received',
    entityType: 'job_request',
    entityId: draft.id,
    orderId: draft.id,
    customerName: '',
    customerEmail: session.customer_details?.email || session.customer_email || '',
    customerPhone: '',
    orderType: draft.serviceType,
    notes: draft.notes || '',
    milesEstimate: draft.serviceMilesFinal ?? null,
    couponCode: couponCode ?? draft.couponCode ?? null,
    discountCents: discountCents ?? draft.discountCents ?? null,
    tipCents: draft.tipCents ?? null,
    job: {
      serviceType: draft.serviceType,
      pickupAddress: draft.pickupAddress,
      dropoffAddress: draft.dropoffAddress,
      notes: draft.notes || '',
      milesEstimate: draft.serviceMilesFinal ?? null,
    },
    totalAmount: (session.amount_total ?? 0) / 100,
    status: 'Paid / Booked',
    paymentSource: 'order_payment',
    stripeCheckoutSessionId: session.id,
    stripePaymentIntentId: intentId ?? null,
  };
}
