import { deliveryCollectionActive, deliveryBookingAvailableFor } from './delivery-activation';
import { OverageBillingMode } from '@prisma/client';
import { getPrisma } from '@/lib/db';
import { getStripe } from '@/lib/stripe';

export const DELIVERY_PAYMENT_PURPOSE = 'delivery_fee' as const;

export type DeliveryFeePaymentIntentResult = {
  alreadyPaid: boolean;
  amountCents: number;
  paymentIntentId: string | null;
  clientSecret: string | null;
};

export function resolveBillingMode(mode: OverageBillingMode | null | undefined): OverageBillingMode {
  return mode ?? OverageBillingMode.INSTANT;
}

export function shouldRequireDeliveryFeePayment(params: {
  deliveryFeeCents: number | null | undefined;
  deliveryFeePaid: boolean | null | undefined;
  billingMode: OverageBillingMode | null | undefined;
}): boolean {
  const amountCents = Number.isFinite(params.deliveryFeeCents)
    ? Math.max(0, Math.round(Number(params.deliveryFeeCents)))
    : 0;

  if (amountCents <= 0) {
    return false;
  }

  if (resolveBillingMode(params.billingMode) !== OverageBillingMode.INSTANT) {
    return false;
  }

  return params.deliveryFeePaid !== true;
}

export async function ensureDeliveryFeePaymentIntentForRequest(
  deliveryRequestId: string,
): Promise<DeliveryFeePaymentIntentResult> {
  const prisma = getPrisma();

  const request = await prisma.deliveryRequest.findUnique({
    where: { id: deliveryRequestId },
    select: {
      id: true,
      userId: true,
      serviceType: true,
      otwTrueBenefitType: true,
      deliveryFeeCents: true,
      deliveryFeePaid: true,
      deliveryPaymentIntentId: true,
      status: true,
      deliveryCheckoutSessionId: true,
      overageStatus: true,
      overageCents: true,
      overageBillingMode: true,
      user: {
        select: {
          email: true,
          neonAuthId: true,
          membership: {
            select: {
              id: true,
              stripeCustomerId: true,
            },
          },
        },
      },
    },
  });

  if (!request) {
    throw new Error('Delivery request not found');
  }

  const amountCents = Number.isFinite(request.deliveryFeeCents)
    ? Math.max(0, Math.round(Number(request.deliveryFeeCents)))
    : 0;

  if (amountCents < 50 || request.status === 'CANCELED' || request.deliveryCheckoutSessionId) {
    throw new Error('Delivery fee amount is invalid');
  }

  if (
    !shouldRequireDeliveryFeePayment({
      deliveryFeeCents: request.deliveryFeeCents,
      deliveryFeePaid: request.deliveryFeePaid,
      billingMode: request.overageBillingMode,
    })
  ) {
    return {
      alreadyPaid: request.deliveryFeePaid,
      amountCents,
      paymentIntentId: request.deliveryPaymentIntentId,
      clientSecret: null,
    };
  }

  if (!deliveryCollectionActive(request) || !deliveryBookingAvailableFor(request.user.email)) throw new Error('Delivery payments are not active');
  const stripe = getStripe();

  const previous = request.deliveryPaymentIntentId;
  if (previous) {
    const intent = await stripe.paymentIntents.retrieve(previous);
    if (
      intent.id !== previous ||
      intent.currency !== 'usd' ||
      intent.amount !== amountCents ||
      intent.metadata.deliveryRequestId !== request.id ||
      intent.metadata.userId !== request.userId ||
      intent.metadata.purpose !== DELIVERY_PAYMENT_PURPOSE
    )
      throw new Error('Delivery payment mismatch');

    if (intent.status === 'succeeded') {
      if (intent.amount_received !== amountCents) throw new Error('Incorrect amount received');
      const updated = await prisma.deliveryRequest.updateMany({
        where: {
          id: request.id,
          deliveryPaymentIntentId: previous,
          deliveryFeeCents: amountCents,
          status: { not: 'CANCELED' },
        },
        data: {
          deliveryFeePaid: true,
          paymentRequired: request.overageCents > 0 && request.overageStatus !== 'PAID',
        },
      });
      if (!updated.count) throw new Error('Delivery payment changed');
      return { alreadyPaid: true, amountCents, paymentIntentId: previous, clientSecret: null };
    }
    if (intent.status === 'processing') throw new Error('Payment awaiting reconciliation');
    if (intent.status !== 'canceled') {
      if (!intent.client_secret) throw new Error('Missing payment secret');
      return {
        alreadyPaid: false,
        amountCents,
        paymentIntentId: previous,
        clientSecret: intent.client_secret,
      };
    }
  }

  // A delivery purchase must not grant a paid membership.
  let stripeCustomerId = request.user.membership?.stripeCustomerId;
  if (!stripeCustomerId) {
    const customer = await stripe.customers.create(
      {
        email: request.user.email,
        metadata: { userId: request.userId, neonAuthId: request.user.neonAuthId },
      },
      { idempotencyKey: `delivery_customer:${request.userId}` },
    );
    const membership = await prisma.membershipSubscription.upsert({
      where: { userId: request.userId },
      update: {},
      create: { userId: request.userId, stripeCustomerId: customer.id, status: 'INACTIVE' },
    });
    await prisma.membershipSubscription.updateMany({
      where: { id: membership.id, stripeCustomerId: null },
      data: { stripeCustomerId: customer.id },
    });
    stripeCustomerId = (
      await prisma.membershipSubscription.findUniqueOrThrow({
        where: { id: membership.id },
      })
    ).stripeCustomerId;
    if (!stripeCustomerId) throw new Error('Missing payment customer');
  }

  const paymentIntent = await stripe.paymentIntents.create(
    {
      amount: amountCents,
      currency: 'usd',
      customer: stripeCustomerId || undefined,
      automatic_payment_methods: {
        enabled: true,
      },
      metadata: {
        purpose: DELIVERY_PAYMENT_PURPOSE,
        deliveryRequestId: request.id,
        userId: request.userId,
      },
    },
    {
      idempotencyKey: `delivery_fee_request:${request.id}:${previous ?? 'first'}`,
    },
  );

  if (!paymentIntent.client_secret) {
    throw new Error('Stripe did not return delivery payment client secret');
  }

  const bound = await prisma.deliveryRequest.updateMany({
    where: {
      id: request.id,
      userId: request.userId,
      deliveryFeePaid: false,
      deliveryFeeCents: amountCents,
      deliveryCheckoutSessionId: null,
      status: { not: 'CANCELED' },
      overageBillingMode: request.overageBillingMode,
      OR: [{ deliveryPaymentIntentId: previous }, { deliveryPaymentIntentId: paymentIntent.id }],
    },
    data: {
      deliveryPaymentIntentId: paymentIntent.id,
      paymentRequired: true,
      deliveryFeePaid: false,
    },
  });

  if (!bound.count) throw new Error('Payment changed. Refresh the request.');
  return {
    alreadyPaid: false,
    amountCents,
    paymentIntentId: paymentIntent.id,
    clientSecret: paymentIntent.client_secret,
  };
}
