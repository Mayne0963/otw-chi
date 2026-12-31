import { afterResponse } from '@/lib/after-response';
import { sendBookingStatusEmail } from '@/lib/booking-status-email';
import { assertScheduledBookingCapacity } from './scheduled-booking-capacity';
import { queueBookingAcknowledgement } from './booking-acknowledgement-outbox';
import { closeRequestChat } from './request-chat';
import { deliveryCollectionActive, deliveryBookingAvailable, deliveryBookingAvailableFor, deliveryProgramActive } from './delivery-activation';
import { prismaTransactionErrorCode } from './prisma-transaction-error';
import { claimRecurringBookingOccurrence } from './recurring-booking';
import { checkBooking, BookingConflict } from './booking-replay';
import { bookingLocations, type BookingRoad } from './booking-route';
import type { calculatePriceBreakdownCents } from './pricing';
import { prisma } from './db';
import { releaseCardAttempt } from './release-card-attempt';
import { getStripe } from './stripe';
import { calculateServiceMiles } from './service-miles';
import { isServiceTypeAllowedForPlan } from './service-miles-access';
import { UNLIMITED_SERVICE_MILES } from './membership-miles';
import { resolveInitialDeliveryFeePaid } from './delivery-fee-settlement';
import { getMembershipPlanPerks } from './membership-perks';
import { computeOverage } from './overage';
import { addLineItem, getPeriodKey, recomputePeriodTotal, upsertPeriod } from './overage-invoice';
import { consumeOtwTrueBenefit, isOtwTrueBenefitType } from './otw-true';
import { getChargeableStopCount } from './request-stops';
import {
  Prisma,
  DeliveryRequestStatus,
  OverageBillingMode,
  OverageStatus,
  ServiceMilesTransactionType,
  type DeliveryRequest,
  type ServiceType,
  type Role,
} from '@prisma/client';

export interface SubmitDeliveryRequestInput {
  userId: string;
  serviceType: ServiceType;
  notes?: string;
  scheduledStart: Date;
  scheduledFor?: Date | null;
  isScheduled?: boolean;
  scheduleWindowMinutes?: number;
  road: BookingRoad;
  quotedPlan?: { id: string; version: string };
  tariff?: ReturnType<typeof calculatePriceBreakdownCents>;
  quotedAt?: Date;
  waitMinutes?: number;
  sitAndWait?: boolean;
  returnOrExchange?: boolean;
  cashHandling?: boolean;
  peakHours?: boolean;
  prioritySlot?: boolean;
  preferredDriverId?: string;
  lockToPreferred?: boolean;
  idempotencyKey: string;
  fingerprint?: string;
  recurringOccurrence?: { id: string; addresses: string[] };
  instructions?: Pick<
    DeliveryRequest,
    | 'orderReference'
    | 'pickupInstructions'
    | 'dropoffInstructions'
    | 'pickupCodeType'
    | 'pickupCodeText'
  >;
  payWithMiles?: boolean;
  overageBillingModeOverride?: OverageBillingMode;

  // New fields for full order support
  restaurantName?: string;
  restaurantWebsite?: string;
  receiptImageData?: string;
  receiptVendor?: string;
  receiptLocation?: string;
  receiptItems?: Prisma.InputJsonValue;
  receiptAuthenticityScore?: number;
  deliveryFeeCents?: number;
  deliveryFeePaid?: boolean;
  deliveryCheckoutSessionId?: string;
  couponCode?: string;
  discountCents?: number;
  tipCents?: number;
  otwTrueBenefitType?: string | null;
}

export interface SubmitDeliveryRequestResult {
  request: DeliveryRequest;
  replayed: boolean;
  paymentRequired: boolean;
  overageMiles: number;
  overageCents: number;
  overageBillingMode: OverageBillingMode | null;
  overagePaymentIntentId: string | null;
  overageClientSecret: string | null;
}

export const DEFAULT_SCHEDULE_WINDOW_MINUTES = 30;
export const DEFAULT_DISPATCH_LEAD_MINUTES = 45;

function normalizeScheduleWindowMinutes(value: number | null | undefined): number {
  if (!Number.isFinite(value)) return DEFAULT_SCHEDULE_WINDOW_MINUTES;
  return Math.min(180, Math.max(5, Math.round(Number(value))));
}

export async function ensureOveragePaymentIntentForRequest(
  requestId: string
): Promise<{ paymentIntentId: string; clientSecret: string }> {
  const request = await prisma.deliveryRequest.findUnique({
    where: { id: requestId },
    include: {
      user: {
        include: {
          membership: {
            include: {
              plan: true,
            },
          },
        },
      },
    },
  });

  if (!request) {
    throw new Error('Delivery request not found for overage payment');
  }

  if (
    request.status === 'CANCELED' || request.overageStatus === OverageStatus.PAID ||
    request.overageBillingMode !== OverageBillingMode.INSTANT ||
    request.overageMiles <= 0 ||
    request.overageCents <= 0
  ) {
    throw new Error('Request is not eligible for instant overage payment');
  }

  if (!deliveryCollectionActive(request) || !deliveryBookingAvailableFor(request.user.email)) throw new Error('Delivery payments are not active');
  const stripe = getStripe();

  if (request.overagePaymentIntentId) {
    const existingIntent = await stripe.paymentIntents.retrieve(request.overagePaymentIntentId);
    if (existingIntent.status === 'processing' || existingIntent.status === 'succeeded') {
      throw new Error('Overage payment awaiting reconciliation');
    }
    if (existingIntent.status !== 'canceled') {
      if (!existingIntent.client_secret || existingIntent.amount !== request.overageCents ||
          existingIntent.currency !== 'usd' || existingIntent.metadata.deliveryRequestId !== request.id ||
          existingIntent.metadata.userId !== request.userId || existingIntent.metadata.purpose !== 'overage_payment') {
        throw new Error('Overage payment mismatch');
      }
      return {
        paymentIntentId: existingIntent.id,
        clientSecret: existingIntent.client_secret,
      };
    }
  }

  const membership = request.user.membership;
  if (!membership) {
    throw new Error('Active membership required for overage payment');
  }

  let stripeCustomerId = membership.stripeCustomerId;
  if (!stripeCustomerId) {
    const customer = await stripe.customers.create({
      email: request.user.email || undefined,
      metadata: {
        userId: request.userId,
        neonAuthId: request.user.neonAuthId,
      },
    }, { idempotencyKey: `delivery_customer:${request.userId}` });

    stripeCustomerId = customer.id;
    await prisma.membershipSubscription.update({
      where: { userId: request.userId },
      data: { stripeCustomerId },
    });
  }

  const paymentIntent = await stripe.paymentIntents.create(
    {
      amount: request.overageCents,
      currency: 'usd',
      customer: stripeCustomerId || undefined,
      automatic_payment_methods: {
        enabled: true,
      },
      metadata: {
        purpose: 'overage_payment',
        userId: request.userId,
        deliveryRequestId: request.id,
      },
    },
    {
      idempotencyKey: `overage_request:${request.id}:${request.overagePaymentIntentId ?? "first"}`,
    }
  );

  if (!paymentIntent.client_secret) {
    throw new Error('Stripe did not return overage client secret');
  }

  const bound = await prisma.deliveryRequest.updateMany({
    where: {
      id: request.id, status: { not: 'CANCELED' }, overageStatus: { not: OverageStatus.PAID },
      overageBillingMode: OverageBillingMode.INSTANT, overageCents: request.overageCents,
      OR: [{ overagePaymentIntentId: request.overagePaymentIntentId }, { overagePaymentIntentId: paymentIntent.id }],
    },
    data: { overagePaymentIntentId: paymentIntent.id },
  });
  if (!bound.count) throw new Error('Overage payment changed');

  return {
    paymentIntentId: paymentIntent.id,
    clientSecret: paymentIntent.client_secret,
  };
}

export async function submitDeliveryRequest(
  input: SubmitDeliveryRequestInput,
): Promise<SubmitDeliveryRequestResult> {
  const { userId, serviceType, scheduledStart, payWithMiles = true } = input;
  if (!deliveryBookingAvailable() || !deliveryProgramActive(serviceType, input.otwTrueBenefitType)) {
    throw new Error('Operational booking unavailable for this service');
  }


  const hasScheduledFor =
    input.scheduledFor instanceof Date && !Number.isNaN(input.scheduledFor.getTime());
  const isScheduled = Boolean(input.isScheduled && hasScheduledFor);
  const scheduledFor = isScheduled ? new Date(input.scheduledFor!.getTime()) : null;
  const effectiveScheduledStart = scheduledFor ?? scheduledStart;
  const scheduleWindowMinutes = normalizeScheduleWindowMinutes(input.scheduleWindowMinutes);
  const dispatchAt = scheduledFor
    ? new Date(scheduledFor.getTime() - DEFAULT_DISPATCH_LEAD_MINUTES * 60 * 1000)
    : null;

  const book = () => prisma.$transaction(
    async (tx) => {
      if (input.idempotencyKey) {
        const existing = await tx.deliveryRequest.findUnique({
          where: { userId_idempotencyKey: { userId, idempotencyKey: input.idempotencyKey } },
        });
        if (existing) return checkBooking(existing, input.fingerprint);
      }
      if (input.recurringOccurrence && !(await claimRecurringBookingOccurrence(tx, {
        ...input.recurringOccurrence, userId, serviceType, scheduledAt: scheduledFor,
      }))) throw new BookingConflict();

      const user = await tx.user.findUnique({
        where: { id: userId },
        include: {
          membership: {
            include: {
              plan: true,
            },
          },
          serviceMilesWallet: true,
        },
      });

      if (!user) throw new Error('User not found');
      if (!deliveryBookingAvailableFor(user.email)) throw new Error('Synthetic booking requires a test customer');
      if (
        !user.membership ||
        user.membership.status !== 'ACTIVE' ||
        (user.membership.currentPeriodEnd && user.membership.currentPeriodEnd <= new Date())
      ) {
        throw new Error('Active membership required');
      }

      const plan = user.membership.plan;
      if (!plan) throw new Error('Membership plan not found');
      if (
        input.quotedPlan &&
        (input.quotedPlan.id !== plan.id ||
          input.quotedPlan.version !== plan.updatedAt.toISOString())
      )
        throw new Error('Plan changed. Quote expired.');
      const planPerks = getMembershipPlanPerks(plan);
      const requestedOtwTrueBenefit = isOtwTrueBenefitType(input.otwTrueBenefitType)
        ? input.otwTrueBenefitType
        : null;
      let consumedOtwTrueBenefit: Awaited<ReturnType<typeof consumeOtwTrueBenefit>> | null = null;

      const {
        pickupLocation,
        dropoffLocation,
        routeStops: routeStopsSnapshot,
      } = bookingLocations(input.road);
      const travelMinutes = input.road.travelMinutes;
      const numberOfStops = getChargeableStopCount(routeStopsSnapshot.stops.length);
      if (numberOfStops > 1 && !planPerks.canUseMultiStop) {
        throw new Error('Multi-stop requests require an active OTW Elite or higher membership');
      }
      if (input.sitAndWait && !planPerks.canUseSitAndWait) {
        throw new Error('Sit-and-wait requests are not enabled for this plan');
      }
      if (input.returnOrExchange && !planPerks.canUseReturnOrExchange) {
        throw new Error('Returns and exchanges are not enabled for this plan');
      }

      const wantsPriority =
        Boolean(input.prioritySlot) ||
        Boolean(input.preferredDriverId) ||
        Boolean(input.lockToPreferred);
      if (wantsPriority && !planPerks.canUsePrioritySlot) {
        throw new Error('Priority scheduling is not enabled for this plan');
      }
      if (input.lockToPreferred && !input.preferredDriverId) {
        throw new Error('Preferred driver is required when locking');
      }
      if (input.lockToPreferred && !planPerks.canLockPreferredDriver) {
        throw new Error('Preferred-driver lock is not enabled for this plan');
      }

      if (requestedOtwTrueBenefit) {
        consumedOtwTrueBenefit = await consumeOtwTrueBenefit(tx, {
          userId: user.id,
          email: user.email,
          serviceType,
          benefitType: requestedOtwTrueBenefit,
        });
      }

      if (
        !consumedOtwTrueBenefit &&
        !isServiceTypeAllowedForPlan(plan.allowedServiceTypes, serviceType)
      ) {
        throw new Error(`Service type ${serviceType} not allowed for this plan`);
      }

      if (input.cashHandling && !planPerks.canUseCashHandling) {
        throw new Error('Cash handling is not allowed for this plan');
      }

      const quotedAt = input.quotedAt ?? new Date();
      const quote = calculateServiceMiles({
        travelMinutes,
        serviceType,
        scheduledStart: effectiveScheduledStart,
        quotedAt,
        waitMinutes: input.waitMinutes,
        sitAndWait: input.sitAndWait,
        numberOfStops,
        returnOrExchange: input.returnOrExchange,
        cashHandling: input.cashHandling,
        peakHours: input.peakHours,
        advanceDiscountMax: plan.advanceDiscountMax,
      });

      await assertScheduledBookingCapacity(tx, { scheduledFor, dispatchAt, scheduleWindowMinutes,
        estimatedMinutes: quote.estimatedMinutes });
      const requiredMiles = quote.serviceMilesFinal;
      const wallet = await tx.serviceMilesWallet.upsert({
        where: { userId: user.id },
        update: {},
        create: { userId: user.id },
      });
      const effectivePayWithMiles = payWithMiles && !consumedOtwTrueBenefit;

      const isUnlimited =
        wallet.balanceMiles === UNLIMITED_SERVICE_MILES ||
        plan.monthlyServiceMiles === UNLIMITED_SERVICE_MILES;

      let milesUsed = 0;
      let overageMiles = 0;
      let overageCents = 0;
      let overageBillingMode: OverageBillingMode | null = null;
      let overageStatus: OverageStatus = OverageStatus.NONE;
      let paymentRequired = false;
      let invoicePeriodId: string | null = null;

      if (effectivePayWithMiles) {
        overageBillingMode = input.overageBillingModeOverride ?? plan.overageBillingMode;

        const availableMiles = isUnlimited ? requiredMiles : Math.max(0, wallet.balanceMiles);
        const overage = computeOverage({
          requiredMiles,
          availableMiles,
          rateCentsPerMile: plan.overageRateCentsPerMile,
          minCents: plan.overageMinimumCents,
        });

        milesUsed = overage.milesUsed;
        overageMiles = overage.overageMiles;
        overageCents = overage.overageCents;

        if (overageMiles > 0 && plan.overageRateCentsPerMile <= 0) {
          throw new Error('Membership plan overage pricing is not configured');
        }

        if (
          overageBillingMode === OverageBillingMode.INVOICE &&
          overageCents > 0 &&
          plan.overageCreditLimitCents > 0
        ) {
          const periodKey = getPeriodKey(new Date());
          const period = await upsertPeriod(tx, userId, periodKey);
          const { totalCents } = await recomputePeriodTotal(tx, period.id);

          if (totalCents + overageCents > plan.overageCreditLimitCents) {
            throw new Error(
              `Overage credit limit exceeded for ${periodKey}. Available credit: ${Math.max(
                0,
                plan.overageCreditLimitCents - totalCents,
              )} cents.`,
            );
          }

          invoicePeriodId = period.id;
        }

        if (!isUnlimited && milesUsed > 0) {
          const deduction = await tx.serviceMilesWallet.updateMany({
            where: { id: wallet.id, balanceMiles: { gte: milesUsed } },
            data: {
              balanceMiles: {
                decrement: milesUsed,
              },
            },
          });

          if (deduction.count !== 1) {
            throw new Error('Service Miles balance changed. Please retry your request.');
          }
        }

        if (overageMiles > 0) {
          if (overageBillingMode === OverageBillingMode.INSTANT) {
            overageStatus = OverageStatus.PENDING;
            paymentRequired = true;
          } else {
            overageStatus = OverageStatus.PENDING;
          }
        }
      }

      const lockExpiresAtIso =
        input.lockToPreferred && input.preferredDriverId
          ? new Date(quotedAt.getTime() + 30 * 60 * 1000).toISOString()
          : null;
      const deliveryFeeCents = consumedOtwTrueBenefit
        ? 0
        : Number.isFinite(input.deliveryFeeCents)
          ? Math.max(0, Math.round(Number(input.deliveryFeeCents)))
          : 0;
      const deliveryFeePaid = resolveInitialDeliveryFeePaid({
        deliveryFeeCents,
        deliveryFeePaid: input.deliveryFeePaid,
        payWithMiles: effectivePayWithMiles,
        consumedOtwTrueBenefit: Boolean(consumedOtwTrueBenefit),
      });
      const effectivePaymentRequired = consumedOtwTrueBenefit ? false : paymentRequired;
      const quoteBreakdown = {
        ...quote.quoteBreakdown,
        bookingFingerprint: input.fingerprint ?? null,
        routeStops: routeStopsSnapshot,
        road: input.road,
        tariff: input.tariff ?? null,
        dispatchPreferences: {
          prioritySlot: Boolean(input.prioritySlot),
          preferredDriverId: input.preferredDriverId ?? null,
          lockToPreferred: Boolean(input.lockToPreferred),
          lockExpiresAtIso,
        },
        otwTrueBenefit: consumedOtwTrueBenefit
          ? {
              type: consumedOtwTrueBenefit.benefitType,
              ownerUserId: consumedOtwTrueBenefit.ownerUserId,
              employeeId: consumedOtwTrueBenefit.employeeId,
              benefitYear: consumedOtwTrueBenefit.benefitYear,
            }
          : null,
      };

      let request = await tx.deliveryRequest.create({
        data: {
          userId,
          serviceType,
          pickupAddress: pickupLocation.address,
          dropoffAddress: dropoffLocation.address,
          notes: input.notes ?? null,
          ...input.instructions,
          restaurantName: input.restaurantName ?? null,
          restaurantWebsite: input.restaurantWebsite ?? null,
          receiptImageData: input.receiptImageData ?? null,
          receiptVendor: input.receiptVendor ?? null,
          receiptLocation: input.receiptLocation ?? null,
          receiptItems: input.receiptItems ?? Prisma.JsonNull,
          receiptAuthenticityScore: input.receiptAuthenticityScore ?? null,
          deliveryFeeCents,
          deliveryCheckoutSessionId: input.deliveryCheckoutSessionId ?? null,
          couponCode: input.couponCode ?? null,
          discountCents: input.discountCents ?? null,
          tipCents: input.tipCents ?? 0,
          scheduledStart: effectiveScheduledStart,
          scheduledFor,
          isScheduled,
          scheduleWindowMinutes,
          dispatchAt,
          status: DeliveryRequestStatus.REQUESTED,
          idempotencyKey: input.idempotencyKey ?? null,

          estimatedMinutes: quote.estimatedMinutes,
          serviceMilesBase: quote.serviceMilesBase,
          serviceMilesAdders: quote.serviceMilesAdders,
          serviceMilesDiscount: quote.serviceMilesDiscount,
          serviceMilesFinal: requiredMiles,
          milesUsed,
          overageMiles,
          overageCents,
          overageBillingMode,
          overageStatus,
          paymentRequired: effectivePaymentRequired,
          quoteBreakdown: quoteBreakdown as Prisma.InputJsonValue,
          deliveryFeePaid,
          receiptVerifiedAt: input.receiptItems ? new Date() : null,
          otwTrueBenefitType: consumedOtwTrueBenefit?.benefitType ?? null,
          otwTrueOwnerUserId: consumedOtwTrueBenefit?.ownerUserId ?? null,
          otwTrueBenefitYear: consumedOtwTrueBenefit?.benefitYear ?? null,
          otwTrueEmployeeId: consumedOtwTrueBenefit?.employeeId ?? null,

          waitMinutes: input.waitMinutes ?? 0,
        },
      });

      if (effectivePayWithMiles && (isUnlimited || milesUsed > 0)) {
        const ledgerRef = `request:${request.id}:MILES_DEDUCT`;
        await tx.serviceMilesLedger.upsert({
          where: {
            externalRef: ledgerRef,
          },
          update: {},
          create: {
            walletId: wallet.id,
            amount: isUnlimited ? 0 : -milesUsed,
            transactionType: ServiceMilesTransactionType.DEDUCT_REQUEST,
            deliveryRequestId: request.id,
            idempotencyKey: ledgerRef,
            externalRef: ledgerRef,
            description: isUnlimited
              ? `Request recorded for ${serviceType} (${requiredMiles} miles; unlimited plan)`
              : `Request deduction for ${serviceType} (${milesUsed} miles used)`,
          },
        });
      }

      if (
        effectivePayWithMiles &&
        overageBillingMode === OverageBillingMode.INVOICE &&
        overageMiles > 0 &&
        overageCents > 0
      ) {
        const periodKey = getPeriodKey(new Date());
        const period =
          invoicePeriodId !== null
            ? await tx.overageInvoicePeriod.findUnique({ where: { id: invoicePeriodId } })
            : null;
        const resolvedPeriod = period ?? (await upsertPeriod(tx, userId, periodKey));

        await addLineItem(tx, {
          periodId: resolvedPeriod.id,
          userId,
          requestId: request.id,
          overageCents,
        });

        await recomputePeriodTotal(tx, resolvedPeriod.id);

        request = await tx.deliveryRequest.update({
          where: { id: request.id },
          data: {
            overageInvoiceId: resolvedPeriod.id,
            overageStatus: OverageStatus.PENDING,
          },
        });
      }

      if (input.recurringOccurrence) await tx.recurringBookingOccurrence.update({
        where: { id: input.recurringOccurrence.id }, data: { deliveryRequestId: request.id },
      });
      await queueBookingAcknowledgement(tx, request);

      return {
        request,
        replayed: false,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );

  const bookWithRetries = async () => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await book();
      } catch (error) {
        const code = prismaTransactionErrorCode(error);
        if (code !== 'P2034' && code !== 'P2002') throw error;

        const existing = await prisma.deliveryRequest.findUnique({
          where: { userId_idempotencyKey: { userId, idempotencyKey: input.idempotencyKey } },
        });
        if (existing) return checkBooking(existing, input.fingerprint);

        // The competing write may be to the wallet or ledger, before a request row exists.
        // Retry either conflict with a fresh serializable snapshot.
        if (attempt === 5) throw error;
        await waitForTransactionRetry(attempt);
      }
    }
  };

  const txResult = await bookWithRetries();

  let overagePaymentIntentId = txResult.request.overagePaymentIntentId;
  let overageClientSecret: string | null = null;

  if (
    txResult.request.paymentRequired &&
    txResult.request.overageBillingMode === OverageBillingMode.INSTANT &&
    txResult.request.overageMiles > 0 &&
    txResult.request.overageCents > 0
  ) {
    const intent = await ensureOveragePaymentIntentForRequest(txResult.request.id);
    overagePaymentIntentId = intent.paymentIntentId;
    overageClientSecret = intent.clientSecret;
    txResult.request = await prisma.deliveryRequest.findUniqueOrThrow({
      where: { id: txResult.request.id },
    });
  }

  return {
    request: txResult.request,
    replayed: txResult.replayed,
    paymentRequired: txResult.request.paymentRequired,
    overageMiles: txResult.request.overageMiles,
    overageCents: txResult.request.overageCents,
    overageBillingMode: txResult.request.overageBillingMode,
    overagePaymentIntentId,
    overageClientSecret,
  };
}

function waitForTransactionRetry(attempt: number) {
  return new Promise((resolve) => setTimeout(resolve, 15 * 2 ** (attempt - 1) + Math.random() * 15));
}

export class DeliveryCancellationConflict extends Error {}

export async function cancelDeliveryRequest(requestId: string, userId: string, chatActor?: { id: string; role: Role }) {
  const pending = await prisma.deliveryRequest.findFirst({
    where: { id: requestId, userId },
    select: {
      status: true, completedAt: true, deliveryCheckoutSessionId: true, deliveryPaymentIntentId: true,
      deliveryFeePaid: true, overageStatus: true, overagePaymentIntentId: true,
    },
  });
  if (!pending) throw new DeliveryCancellationConflict('Request not found');
  if (pending.completedAt || pending.status === DeliveryRequestStatus.DELIVERED) {
    throw new DeliveryCancellationConflict('Completed requests cannot be canceled');
  }
  if (pending.status !== DeliveryRequestStatus.CANCELED) {
    if (!pending.deliveryFeePaid &&
        !(await releaseCardAttempt(requestId, pending.deliveryCheckoutSessionId, pending.deliveryPaymentIntentId, 'delivery_fee'))) {
      throw new DeliveryCancellationConflict('A delivery payment is processing. Refresh the request before canceling.');
    }
    if (pending.overageStatus !== OverageStatus.PAID &&
        !(await releaseCardAttempt(requestId, null, pending.overagePaymentIntentId, 'overage_payment'))) {
      throw new DeliveryCancellationConflict('An overage payment is processing. Refresh the request before canceling.');
    }
  }
  const cancel = () => prisma.$transaction(
    async (tx) => {
      const request = await tx.deliveryRequest.findFirst({
        where: { id: requestId, userId },
        include: {
          user: {
            include: {
              serviceMilesWallet: true,
            },
          },
        },
      });

      if (!request) throw new DeliveryCancellationConflict('Request not found');
      if (request.completedAt || request.status === DeliveryRequestStatus.DELIVERED) {
        throw new DeliveryCancellationConflict('Completed requests cannot be canceled');
      }

      if (request.status === DeliveryRequestStatus.CANCELED) {
        const previous = await tx.deliveryRequest.findUniqueOrThrow({ where: { id: requestId } });
        return { request: previous, refundAmount: 0, feeAmount: 0, alreadyCanceled: true };
      }

      if (request.deliveryCheckoutSessionId !== pending.deliveryCheckoutSessionId ||
          request.deliveryPaymentIntentId !== pending.deliveryPaymentIntentId ||
          request.overagePaymentIntentId !== pending.overagePaymentIntentId) {
        throw new DeliveryCancellationConflict('Payment changed. Refresh the request before canceling.');
      }

      // Only reverse actual wallet movements. A quote, card payment, or unlimited
      // entitlement is not evidence that any miles left this wallet.
      const wallet = request.user.serviceMilesWallet;
      const debits = wallet && await tx.serviceMilesLedger.aggregate({
        where: {
          walletId: wallet.id, deliveryRequestId: request.id,
          transactionType: ServiceMilesTransactionType.DEDUCT_REQUEST, amount: { lt: 0 },
        },
        _sum: { amount: true },
      });
      const paidMiles = Math.abs(debits?._sum.amount ?? 0);
      let refundAmount = 0;
      let feeAmount = 0;

      const isAssigned = request.assignedDriverId !== null || request.status === DeliveryRequestStatus.ASSIGNED;
      const arrivedStatuses: DeliveryRequestStatus[] = [
        DeliveryRequestStatus.PICKED_UP,
        DeliveryRequestStatus.EN_ROUTE,
        DeliveryRequestStatus.DELIVERED,
      ];
      const isArrived = request.arrivedAt !== null || arrivedStatuses.includes(request.status);

      if (isArrived) {
        feeAmount = 15;
        refundAmount = Math.max(0, paidMiles - feeAmount);
      } else if (isAssigned) {
        feeAmount = 5;
        refundAmount = Math.max(0, paidMiles - feeAmount);
      } else {
        feeAmount = 0;
        refundAmount = paidMiles;
      }

      const cancelled = await tx.deliveryRequest.updateMany({
        where: {
          id: requestId,
          userId,
          status: { not: DeliveryRequestStatus.CANCELED },
        },
        data: { status: DeliveryRequestStatus.CANCELED },
      });
      if (cancelled.count === 1) {
        await closeRequestChat(tx, {
          deliveryRequestId: requestId,
          senderUserId: chatActor?.id ?? userId,
          senderRole: chatActor?.role ?? request.user.role,
        });
      }
      const updatedRequest = await tx.deliveryRequest.findUnique({
        where: { id: requestId },
      });
      if (!updatedRequest) throw new DeliveryCancellationConflict('Request not found');
      if (cancelled.count !== 1) {
        return { request: updatedRequest, refundAmount: 0, feeAmount: 0, alreadyCanceled: true };
      }

      if (wallet && paidMiles > 0) {
        if (wallet.balanceMiles === UNLIMITED_SERVICE_MILES) {
          return { request: updatedRequest, refundAmount: 0, feeAmount, alreadyCanceled: false };
        }

        if (refundAmount > 0) {
          await tx.serviceMilesWallet.update({
            where: { id: wallet.id },
            data: {
              balanceMiles: {
                increment: refundAmount,
              },
            },
          });

          await tx.serviceMilesLedger.create({
            data: {
              walletId: wallet.id,
              amount: refundAmount,
              externalRef: `request:${request.id}:CANCEL_REFUND`,
              transactionType: ServiceMilesTransactionType.ADJUST,
              deliveryRequestId: request.id,
              description: `Cancellation Refund (Fee: ${feeAmount} miles)`,
            },
          });
        }
      }

      return { request: updatedRequest, refundAmount, feeAmount, alreadyCanceled: false };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
  );

  for (let attempt = 1; ; attempt++) {
    try {
      const result = await cancel();
      if (!result.alreadyCanceled) await afterResponse(() => sendBookingStatusEmail(requestId, 'CANCELED'));
      return result;
    } catch (error) {
      if (prismaTransactionErrorCode(error) !== 'P2034' || attempt === 5) throw error;
      // Only the SQL transaction is retried. Card release already finished.
      await waitForTransactionRetry(attempt);
    }
  }
}
