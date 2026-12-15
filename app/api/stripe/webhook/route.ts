/* eslint-disable no-console */
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { MembershipStatus, OverageBillingMode, OverageStatus, Prisma } from '@prisma/client';
import { statusMap, resolveCurrentPeriodEndDate } from '@/lib/stripe-subscription';
import { getPrisma } from '@/lib/db';
import { constructStripeEvent, getStripe } from '@/lib/stripe';
import { redeemPromoCode } from '@/lib/promo-code';
import { activateMembershipInTransaction } from '@/lib/membership-activation';
import { evaluateDeliveryRequestLock } from '@/lib/refunds/lock';
import { sendZapierWebhook } from '@/lib/services/zapier';

export const runtime = 'nodejs';

const PLAN_NAME_BY_CODE = {
  basic: 'OTW BASIC',
  plus: 'OTW PLUS',
  pro: 'OTW PRO',
  elite: 'OTW ELITE',
  black: 'OTW BLACK',
} as const;

const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || '';

export async function POST(req: Request) {
  const body = await req.text();
  const signature = (await headers()).get('Stripe-Signature') as string;

  let event: Stripe.Event;

  try {
    event = constructStripeEvent(body, signature, webhookSecret);
  } catch {
    return new NextResponse('Invalid webhook signature', { status: 400 });
  }
  if (!event.id) return new NextResponse('Missing event ID', { status: 400 });

  const db = getPrisma();
  try {
    // Existing receipts predate processedAt. Never replay them automatically.
    const previous = await db.stripeWebhookEvent.findUnique({
      where: { stripeEventId: event.id }, select: { id: true },
    });
    if (previous) return new NextResponse(null, { status: 200 });
    const context = await prepareSubscription(event);

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const notification = await db.$transaction(async tx => {
          const receipt = await tx.stripeWebhookEvent.createMany({
            data: [{ stripeEventId: event.id, type: event.type, processedAt: new Date() }],
            skipDuplicates: true,
          });
          if (!receipt.count) return;
          return applyEvent(tx, event, context);
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });

        // No external side effects during a transaction or its retries.
        if (notification) {
          await sendZapierWebhook('payment_received', notification).catch(() => {
            console.error('Post-commit payment notification failed');
          });
        }
        return new NextResponse(null, { status: 200 });
      } catch (error) {
        if (attempt < 2 && error instanceof Prisma.PrismaClientKnownRequestError &&
            (error.code === 'P2034' || error.code === 'P2002')) continue;
        throw error;
      }
    }
  } catch {
    console.error('Webhook processing failed', event.id, event.type);
  }
  return new NextResponse('Webhook handler failed', { status: 500 });
}

function objectId(value: string | { id: string } | null | undefined) {
  return typeof value === 'string' ? value : value?.id;
}

function invoiceSubscription(invoice: Stripe.Invoice) {
  const legacy = invoice as Stripe.Invoice & { subscription?: string | Stripe.Subscription };
  return objectId(invoice.parent?.subscription_details?.subscription ?? legacy.subscription);
}

// Provider requests run outside database transactions, even on transaction retries.
async function prepareSubscription(event: Stripe.Event) {
  let subscription: Stripe.Subscription | undefined;
  let fallback: Stripe.Checkout.Session | undefined;
  if (event.type === 'invoice.payment_succeeded' || event.type === 'invoice.paid') {
    const invoice = event.data.object;
    const id = invoiceSubscription(invoice);
    if (id && invoice.metadata?.purpose !== 'overage_invoice') {
      subscription = await getStripe().subscriptions.retrieve(id);
    }
  } else if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const session = event.data.object;
    const id = objectId(session.subscription);
    if (id && session.metadata?.purpose !== 'order_payment' && session.payment_status === 'paid') {
      subscription = await getStripe().subscriptions.retrieve(id, { expand: ['latest_invoice'] });
    }
    return { subscription, fallback };
  } else if (event.type === 'customer.subscription.created' || event.type === 'customer.subscription.updated') {
    subscription = event.data.object;
  }
  const metadata = subscription?.metadata;
  if (subscription && (!metadata?.userId || (!metadata.planCode && !metadata.planName))) {
    const sessions = await getStripe().checkout.sessions.list({ subscription: subscription.id, limit: 1 });
    fallback = sessions.data[0];
  }
  return { subscription, fallback };
}

async function applyEvent(
  prisma: Prisma.TransactionClient,
  event: Stripe.Event,
  prepared: Awaited<ReturnType<typeof prepareSubscription>>,
): Promise<Record<string, unknown> | undefined> {
  let notification: Record<string, unknown> | undefined;
  async function findUserIdFromMetadata(metadata?: Stripe.Metadata | null) {
    const userId = metadata?.userId ? String(metadata.userId) : undefined;
    const neonAuthUserId = metadata?.neonAuthUserId ? String(metadata.neonAuthUserId) : undefined;

    if (userId) {
      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (user) return user.id;
    }
    if (neonAuthUserId) {
      const user = await prisma.user.findUnique({ where: { neonAuthId: neonAuthUserId } });
      if (user) return user.id;
    }
    return undefined;
  }

  async function resolveSubscriptionContext(subscription: Stripe.Subscription, knownSession?: Stripe.Checkout.Session) {
    const stripeCustomerId = objectId(subscription.customer);
    if (!stripeCustomerId) throw new Error('Missing Stripe customer');
    let userId: string | undefined = await findUserIdFromMetadata(knownSession?.metadata || subscription.metadata);

    // 1. Resolve User
    if (!userId) {
      const membership = await prisma.membershipSubscription.findFirst({
        where: { stripeCustomerId },
      });
      userId = membership?.userId ?? undefined;
    }

    // Prepare plan variables
    let planCode = subscription.metadata?.planCode ? String(subscription.metadata.planCode) : undefined;
    let planName = subscription.metadata?.planName ? String(subscription.metadata.planName) : undefined;

    // Use known session metadata if available
    if (knownSession?.metadata) {
       if (!planCode) planCode = knownSession.metadata.planCode ? String(knownSession.metadata.planCode) : undefined;
       if (!planName) planName = knownSession.metadata.planName ? String(knownSession.metadata.planName) : undefined;
    }

    // FALLBACK: If userId or plan info is missing, fetch Checkout Session (if not provided)
    if ((!userId || (!planCode && !planName)) && !knownSession) {
      const session = prepared.fallback;
      if (session?.metadata) {
        if (!userId) userId = await findUserIdFromMetadata(session.metadata);
        planCode ??= session.metadata.planCode;
        planName ??= session.metadata.planName;
      }
    }

    if (!userId) {
        console.warn(`[Stripe Webhook] CRITICAL: Could not resolve userId for subscription ${subscription.id}`);
        return null;
    }

    // 2. Resolve Plan
    const status = statusMap[subscription.status] ?? 'INACTIVE';
    const priceId = subscription.items.data[0]?.price?.id;
    if (!priceId) throw new Error('Missing subscription price');
    
    let planRecord = priceId
      ? await prisma.membershipPlan.findFirst({ where: { stripePriceId: priceId } })
      : null;
    
    if (!planRecord) {
      console.log(`[Stripe Webhook] Plan not found by priceId ${priceId}. Trying metadata...`);
      
      const nameFromCode =
        planCode && planCode in PLAN_NAME_BY_CODE
          ? PLAN_NAME_BY_CODE[planCode as keyof typeof PLAN_NAME_BY_CODE]
          : undefined;
      
      const resolvedName = nameFromCode || planName;
      
      if (resolvedName) {
        console.log(`[Stripe Webhook] Found plan name: ${resolvedName}`);
        planRecord = await prisma.membershipPlan.findFirst({
          where: { name: { equals: resolvedName, mode: 'insensitive' } },
        });
      }
    }



    if (planRecord?.stripePriceId && planRecord.stripePriceId !== priceId) {
      throw new Error('Mismatched subscription price');
    }
    const currentPeriodEnd = resolveCurrentPeriodEndDate(subscription);

    return {
      userId,
      status,
      priceId,
      planRecord,
      currentPeriodEnd,
      stripeCustomerId
    };
  }

  async function upsertMembershipFromStripeSubscription(subscription: Stripe.Subscription) {
    const context = await resolveSubscriptionContext(subscription);
    if (!context) throw new Error("Missing subscription owner");

    // Lifecycle updates do not prove payment. Only a settled invoice or paid
    // checkout may allocate miles.
    const { userId, status, priceId, planRecord, currentPeriodEnd, stripeCustomerId } = context;



    await prisma.membershipSubscription.upsert({
      where: { userId },
      update: {
        status,
        currentPeriodEnd,
        stripeCustomerId,
        stripeSubId: subscription.id,
        ...(priceId ? { stripePriceId: priceId } : {}),
        ...(planRecord?.id ? { planId: planRecord.id } : {}),
      },
      create: {
        userId,
        status,
        currentPeriodEnd,
        stripeCustomerId,
        stripeSubId: subscription.id,
        ...(priceId ? { stripePriceId: priceId } : {}),
        ...(planRecord?.id ? { planId: planRecord.id } : {}),
      },
    });
  }

  async function createStripePaymentTransaction(input: {
    stripeReference: string;
    userId: string;
    amountCents: number;
    orderId?: string | null;
    status?: string;
    metadata?: Record<string, unknown>;
  }) {
    if (!input.stripeReference || !Number.isSafeInteger(input.amountCents) || input.amountCents < 0) {
      throw new Error('Invalid payment reference or amount');
    }
    const result = await prisma.paymentTransaction.createMany({
      skipDuplicates: true,
      data: {
        stripeReference: input.stripeReference,
        userId: input.userId,
        amountCents: input.amountCents,
        currency: 'usd',
        status: input.status ?? 'SUCCEEDED',
        provider: 'STRIPE',
        orderId: input.orderId ?? null,
        metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
      },
    });
    if (result.count) return true;
    const existing = await prisma.paymentTransaction.findUnique({ where: { stripeReference: input.stripeReference } });
    if (!existing || existing.userId !== input.userId || existing.amountCents !== input.amountCents ||
        existing.orderId !== (input.orderId ?? null)) throw new Error('Payment reference conflict');
    return false;
  }

  async function resolveOveragePeriodFromInvoice(invoice: Stripe.Invoice) {
    const metadata = invoice.metadata ?? {};
    const userId = metadata.userId ? String(metadata.userId) : null;
    const periodId = metadata.periodId ? String(metadata.periodId) : null;
    const periodKey = metadata.periodKey ? String(metadata.periodKey) : null;

    if (!userId) return null;

    if (periodId) {
      return prisma.overageInvoicePeriod.findUnique({
        where: { id: periodId, userId },
      });
    }

    if (!periodKey) return null;

    return prisma.overageInvoicePeriod.findUnique({
      where: {
        userId_periodKey: {
          userId,
          periodKey,
        },
      },
    });
  }

  async function markOverageInvoicePaid(invoice: Stripe.Invoice) {
    const period = await resolveOveragePeriodFromInvoice(invoice);
    if (!period || (period.stripeInvoiceId && period.stripeInvoiceId !== invoice.id)) {
      throw new Error('Unknown overage invoice');
    }

    if (period.totalCents !== invoice.amount_paid) throw new Error('Overage amount mismatch');
    {
      await prisma.overageInvoicePeriod.update({
        where: { id: period.id },
        data: {
          status: OverageStatus.PAID,
          stripeInvoiceId: invoice.id,
        },
      });

      await prisma.overageLineItem.updateMany({
        where: { periodId: period.id },
        data: { status: OverageStatus.PAID },
      });

      const lineItems = await prisma.overageLineItem.findMany({
        where: { periodId: period.id },
        select: { deliveryRequestId: true },
      });

      await prisma.deliveryRequest.updateMany({
        where: {
          id: { in: lineItems.map((item) => item.deliveryRequestId) },
        },
        data: {
          overageStatus: OverageStatus.PAID,
          overageInvoiceId: invoice.id,
          paymentRequired: false,
        },
      });
    }

    await createStripePaymentTransaction({
      stripeReference: invoice.id,
      userId: period.userId,
      amountCents: invoice.amount_paid || 0,
      orderId: `OVERAGE:${period.periodKey}`,
      metadata: {
        purpose: 'overage_invoice',
        periodId: period.id,
        periodKey: period.periodKey,
        stripeInvoiceId: invoice.id,
      },
    });
  }

  async function markOverageInvoiceFailed(invoice: Stripe.Invoice) {
    const period = await resolveOveragePeriodFromInvoice(invoice);
    if (!period || (period.stripeInvoiceId && period.stripeInvoiceId !== invoice.id)) {
      throw new Error('Unknown overage invoice');
    }

    if (period.status === OverageStatus.PAID) return;
    {
      await prisma.overageInvoicePeriod.update({
        where: { id: period.id },
        data: {
          status: OverageStatus.FAILED,
          stripeInvoiceId: invoice.id,
        },
      });

      await prisma.overageLineItem.updateMany({
        where: { periodId: period.id },
        data: { status: OverageStatus.FAILED },
      });

      const lineItems = await prisma.overageLineItem.findMany({
        where: { periodId: period.id },
        select: { deliveryRequestId: true },
      });

      await prisma.deliveryRequest.updateMany({
        where: {
          id: { in: lineItems.map((item) => item.deliveryRequestId) },
        },
        data: {
          overageStatus: OverageStatus.FAILED,
          overageInvoiceId: invoice.id,
        },
      });

      await prisma.membershipSubscription.updateMany({
        where: { userId: period.userId },
        data: { status: MembershipStatus.PAST_DUE },
      });
    }
  }

  {
    if (event.type === 'payment_intent.succeeded') {
      const paymentIntent = event.data.object as Stripe.PaymentIntent;
      const metadata = paymentIntent.metadata ?? {};

      if (metadata.purpose === 'overage_payment' || metadata.purpose === 'delivery_fee') {
        if (!metadata.deliveryRequestId || !metadata.userId || paymentIntent.currency !== 'usd' ||
            paymentIntent.amount_received <= 0) throw new Error('Invalid request payment');
      }
      if (metadata.purpose === 'overage_payment') {
        const deliveryRequestId = metadata.deliveryRequestId ? String(metadata.deliveryRequestId) : null;
        const userId = metadata.userId ? String(metadata.userId) : null;

        if (deliveryRequestId && userId) {
          const settled = await prisma.deliveryRequest.updateMany({
            where: {
              id: deliveryRequestId,
              userId,
              overageCents: paymentIntent.amount_received,
              overagePaymentIntentId: paymentIntent.id,
            },
            data: {
              paymentRequired: false,
              overageStatus: OverageStatus.PAID,
              overagePaymentIntentId: paymentIntent.id,
            },
          });

          if (!settled.count) throw new Error('Overage payment mismatch');
          await createStripePaymentTransaction({
            stripeReference: paymentIntent.id,
            userId,
            amountCents: paymentIntent.amount_received || paymentIntent.amount || 0,
            orderId: deliveryRequestId,
            metadata: {
              purpose: 'overage_payment',
              deliveryRequestId,
              stripePaymentIntentId: paymentIntent.id,
            },
          });
        }
      } else if (metadata.purpose === 'delivery_fee') {
        const deliveryRequestId = metadata.deliveryRequestId ? String(metadata.deliveryRequestId) : null;
        const userId = metadata.userId ? String(metadata.userId) : null;

        if (deliveryRequestId && userId) {
          const deliveryRequest = await prisma.deliveryRequest.findFirst({
            where: {
              id: deliveryRequestId,
              userId,
            },
            select: {
              id: true,
              deliveryFeePaid: true,
              deliveryFeeCents: true,
              overageBillingMode: true,
              overageStatus: true,
              overageCents: true,
              paymentRequired: true,
              deliveryPaymentIntentId: true,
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

          if (!deliveryRequest || deliveryRequest.deliveryFeeCents !== paymentIntent.amount_received ||
              deliveryRequest.deliveryPaymentIntentId !== paymentIntent.id) throw new Error('Delivery payment mismatch');

          {
            const needsOverage = deliveryRequest.overageBillingMode === OverageBillingMode.INSTANT &&
              deliveryRequest.overageStatus !== OverageStatus.PAID && deliveryRequest.overageCents > 0;
            if (
              !deliveryRequest.deliveryFeePaid ||
              deliveryRequest.paymentRequired !== needsOverage
            ) {
              await prisma.deliveryRequest.update({
                where: { id: deliveryRequest.id },
                data: {
                  deliveryFeePaid: true,
                  paymentRequired: needsOverage,
                  deliveryPaymentIntentId: paymentIntent.id,
                },
              });
            }

            const recorded = await createStripePaymentTransaction({
              stripeReference: paymentIntent.id,
              userId,
              amountCents: paymentIntent.amount_received || paymentIntent.amount || 0,
              orderId: deliveryRequestId,
              metadata: {
                purpose: 'delivery_fee',
                deliveryRequestId,
                stripePaymentIntentId: paymentIntent.id,
              },
            });

            // Trigger Zapier Webhook for Paid Order
            if (recorded) notification = {
              schemaVersion: 1,
              requestId: paymentIntent.id,
              submittedAt: new Date((paymentIntent.created ?? Math.floor(Date.now() / 1000)) * 1000).toISOString(),
              businessType: 'otw',
              feature: 'payments',
              action: 'received',
              entityType: 'job_request',
              entityId: deliveryRequestId,
              orderId: deliveryRequestId,
              customerName: '',
              customerEmail: paymentIntent.receipt_email || '',
              customerPhone: '',
              orderType: deliveryRequest.serviceType,
              notes: deliveryRequest.notes || '',
              milesEstimate: deliveryRequest.serviceMilesFinal ?? null,
              couponCode: deliveryRequest.couponCode ?? null,
              discountCents: deliveryRequest.discountCents ?? null,
              tipCents: deliveryRequest.tipCents ?? null,
              job: {
                serviceType: deliveryRequest.serviceType,
                pickupAddress: deliveryRequest.pickupAddress,
                dropoffAddress: deliveryRequest.dropoffAddress,
                notes: deliveryRequest.notes || '',
                milesEstimate: deliveryRequest.serviceMilesFinal ?? null,
              },
              totalAmount: (paymentIntent.amount_received || paymentIntent.amount || 0) / 100,
              status: 'Paid / Booked',
              paymentSource: 'delivery_fee',
              stripePaymentIntentId: paymentIntent.id,
            };
          }
        }
      }
    } else if (event.type === 'payment_intent.payment_failed') {
      const paymentIntent = event.data.object as Stripe.PaymentIntent;
      const metadata = paymentIntent.metadata ?? {};

      if (metadata.purpose === 'delivery_fee') {
        const deliveryRequestId = metadata.deliveryRequestId ? String(metadata.deliveryRequestId) : null;
        const userId = metadata.userId ? String(metadata.userId) : null;

        if (deliveryRequestId && userId) {
          await prisma.deliveryRequest.updateMany({
            where: {
              id: deliveryRequestId,
              userId,
              deliveryFeePaid: false,
              deliveryPaymentIntentId: paymentIntent.id,
            },
            data: {
              paymentRequired: true,
              deliveryFeePaid: false,
              deliveryPaymentIntentId: paymentIntent.id,
            },
          });
        }
      }
    } else if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      const session = event.data.object as Stripe.Checkout.Session;

      if (session.payment_status !== 'paid' &&
          !(session.payment_status === 'no_payment_required' && session.amount_total === 0)) return;
      if (session.metadata?.purpose === 'order_payment') {
        if (session.currency !== 'usd' || session.amount_total === null) throw new Error('Invalid order currency or total');
        const metadataUserId = await findUserIdFromMetadata(session.metadata);
        const metadataRequestId = session.metadata.deliveryRequestId
          ? String(session.metadata.deliveryRequestId)
          : null;
        const clientReferenceRequestId = session.client_reference_id
          ? String(session.client_reference_id)
          : null;

        const requestSelect = {
          id: true,
          userId: true,
          deliveryCheckoutSessionId: true,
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
        } as const;

        let draft = metadataRequestId
          ? await prisma.deliveryRequest.findUnique({
              where: { id: metadataRequestId },
              select: requestSelect,
            })
          : null;

        if (!draft && clientReferenceRequestId && clientReferenceRequestId !== metadataRequestId) {
          draft = await prisma.deliveryRequest.findUnique({
            where: { id: clientReferenceRequestId },
            select: requestSelect,
          });
        }

        if (!draft) {
          draft = await prisma.deliveryRequest.findFirst({
            where: { deliveryCheckoutSessionId: session.id },
            select: requestSelect,
          });
        }

        if (draft) {
          if (draft.deliveryCheckoutSessionId && draft.deliveryCheckoutSessionId !== session.id) {
            throw new Error('Checkout session mismatch');
          }
          const couponCode = session.metadata.couponCode || null;
          const parsedMetadataDiscountCents = session.metadata.discountCents
            ? Number.parseInt(session.metadata.discountCents, 10)
            : NaN;
          const metadataDiscountCents =
            Number.isFinite(parsedMetadataDiscountCents) && parsedMetadataDiscountCents > 0
              ? parsedMetadataDiscountCents
              : null;
          const checkoutDiscountCents = session.total_details?.amount_discount ?? 0;
          const discountCents =
            metadataDiscountCents !== null
              ? metadataDiscountCents
              : checkoutDiscountCents > 0
                ? checkoutDiscountCents
                : null;
          const promoCodeId = session.metadata.promoCodeId || null;

          await prisma.deliveryRequest.update({
            where: { id: draft.id },
            data: {
              deliveryFeePaid: true,
              paymentRequired:
                draft.overageBillingMode === OverageBillingMode.INSTANT &&
                draft.overageStatus !== OverageStatus.PAID &&
                draft.overageMiles > 0 &&
                (draft.overageCents ?? 0) > 0,
              ...(couponCode ? { couponCode } : {}),
              ...(discountCents !== null ? { discountCents } : {}),
            },
          });

          if (promoCodeId) {
            const redemptionUserId = metadataUserId ?? draft.userId;
            try {
              await redeemPromoCode(promoCodeId, redemptionUserId, draft.id, prisma);
              console.log(
                `[Stripe Webhook] Redeemed promo code ${promoCodeId} for user ${redemptionUserId} order ${draft.id}`,
              );
            } catch (err) {
              // Ignore "already redeemed" errors for idempotency
              console.log(`[Stripe Webhook] Promo redemption note: ${err instanceof Error ? err.message : 'Unknown'}`);
            }
          }

          const recorded = await createStripePaymentTransaction({
            stripeReference: objectId(session.payment_intent) ?? session.id,
            userId: draft.userId,
            amountCents: session.amount_total ?? 0,
            orderId: draft.id,
            metadata: { purpose: 'order_payment', stripeCheckoutSessionId: session.id },
          });
          if (recorded) notification = {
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
            stripePaymentIntentId: objectId(session.payment_intent) ?? null,
          };
        } else {
          throw new Error('Order payment not matched');
        }
        return notification;
      }

      const subscriptionId = objectId(session.subscription);
      if (!subscriptionId || session.payment_status !== 'paid') return;
      const subscription = prepared.subscription;
      if (!subscription || subscription.id !== subscriptionId) throw new Error('Missing subscription');
      const context = await resolveSubscriptionContext(subscription, session);
      const invoiceId = objectId(session.invoice);
      if (objectId(subscription.latest_invoice) && objectId(subscription.latest_invoice) !== invoiceId) {
        // A delayed checkout event cannot establish the terms of another period.
        return;
      }
      if (!context?.planRecord || !invoiceId || context.stripeCustomerId !== objectId(session.customer)) {
        throw new Error('Incomplete membership checkout');
      }
      await activateMembershipInTransaction(prisma, {
        ...context, planRecord: context.planRecord, invoiceId, subscriptionId,
      });
    } else if (event.type === 'customer.subscription.created') {
      const subscription = event.data.object as Stripe.Subscription;
      await upsertMembershipFromStripeSubscription(subscription);
    } else if (event.type === 'customer.subscription.updated') {
      const subscription = event.data.object as Stripe.Subscription;
      await upsertMembershipFromStripeSubscription(subscription);
    } else if (event.type === 'invoice.payment_succeeded' || event.type === 'invoice.paid') {
      const invoice = event.data.object as Stripe.Invoice;
      if (invoice.status !== 'paid') return;
      if (invoice.currency !== 'usd') throw new Error('Unexpected invoice currency');
      if (invoice.metadata?.purpose === 'overage_invoice') {
        await markOverageInvoicePaid(invoice);
        return;
      }

      const subscriptionId = invoiceSubscription(invoice);
      if (!subscriptionId) return;
      const subscription = prepared.subscription;
      if (!subscription || subscription.id !== subscriptionId) throw new Error('Missing subscription');
      const context = await resolveSubscriptionContext(subscription);
      if (!context?.planRecord || context.stripeCustomerId !== objectId(invoice.customer)) {
        throw new Error('Unresolved invoice owner or plan');
      }
      // Mid-cycle adjustments collect money without starting a new credit period.
      if (invoice.billing_reason !== 'subscription_update' && invoice.billing_reason !== 'subscription_threshold') {
        await activateMembershipInTransaction(prisma, {
          ...context, planRecord: context.planRecord, subscriptionId, invoiceId: invoice.id,
        });
      }
      if (invoice.amount_paid > 0) {
        await createStripePaymentTransaction({
          stripeReference: invoice.id,
          userId: context.userId,
          amountCents: invoice.amount_paid,
          metadata: { purpose: 'membership_invoice', stripeInvoiceId: invoice.id, subscriptionId },
        });
      }
    } else if (event.type === 'invoice.payment_failed') {
      const invoice = event.data.object as Stripe.Invoice;
      if (invoice.metadata?.purpose === 'overage_invoice') {
        await markOverageInvoiceFailed(invoice);
        return;
      }
    } else if (event.type === 'customer.subscription.deleted') {
      const subscription = event.data.object as Stripe.Subscription;
      const stripeCustomerId = objectId(subscription.customer);
      if (!stripeCustomerId) throw new Error('Missing Stripe customer');
      
      let userId: string | undefined = await findUserIdFromMetadata(subscription.metadata);
      if (!userId) {
        const membership = await prisma.membershipSubscription.findFirst({
          where: { stripeCustomerId }
        });
        userId = membership?.userId ?? undefined;
      }

      if (userId) {
        await prisma.membershipSubscription.upsert({
          where: { userId },
          update: {
            status: 'CANCELED',
            stripeSubId: subscription.id,
            stripeCustomerId,
          },
          create: {
            userId,
            status: 'CANCELED',
            stripeSubId: subscription.id,
            stripeCustomerId,
          },
        });
      }
    } else if (event.type === 'charge.refunded') {
      const charge = event.data.object as Stripe.Charge;
      const deliveryRequestId = charge.metadata.deliveryRequestId;

      if (deliveryRequestId) {
        const lockEvaluation = await evaluateDeliveryRequestLock(deliveryRequestId, prisma);

        if (lockEvaluation.locked) {
          const refundAmount = charge.amount_refunded;
          const deliveryRequest = await prisma.deliveryRequest.findUnique({
            where: { id: deliveryRequestId },
            include: { orderConfirmation: true },
          });

          if (deliveryRequest?.orderConfirmation?.disputedItems) {
            const disputedItems = deliveryRequest.orderConfirmation.disputedItems as any[];
            const maxRefundable = disputedItems.reduce((acc, item) => acc + (item.price * item.quantity), 0) * 100;

            if (refundAmount > maxRefundable) {
              // This should ideally be handled before the refund is initiated
              console.error(`Refund for locked order ${deliveryRequestId} exceeds disputed item total.`);
            }
          }
        }

        await prisma.receiptAudit.create({
          data: {
            deliveryRequestId,
            action: 'REFUND',
            performedBy: 'STRIPE_WEBHOOK',
            metadata: { 
              chargeId: charge.id,
              refundId: charge.refunds?.data?.[0]?.id ?? null,
              amount: charge.amount_refunded,
             },
          },
        });
      }
    }
  }
  return notification;
}
